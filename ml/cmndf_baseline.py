"""
Baseline de limiar de CMNDF (YIN) para voz limpa vs distorcida.

Mesmos folds por cantor e mesmas degradacoes da CNN/RF (Tabelas XIV e XV).
Sem treino de rede: so escolhe UM limiar t por fold, nas janelas de treino limpas.

Pre-requisitos: 03_preprocess.py, 04_splits.py e os instrumentais do 12_reference_vocal.py
(outputs/stems/htdemucs/{Hugs,LP,Rosa}/no_vocals.wav).
Uso:
    python cmndf_baseline.py                 # usa/gera o cache outputs/windows_wave.npy
    python cmndf_baseline.py --folds 0 --max-windows 300   # teste rapido
Saida: outputs/cmndf_baseline.csv (condicao; feature; BA; recalls; desvio)
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.signal import butter, sosfilt

from common import AUDIO_DIR, OUT_DIR, SEED, SR, TARGET_RMS

FRAME, HOP, W = 1024, 160, 512  # janela 64 ms, passo 10 ms, integracao 32 ms
TAU_MIN = int(SR / 1000)  # 1000 Hz
TAU_MAX = int(SR / 65)  # 65 Hz
CONF_THR = 0.20  # limiar de "pitch confiavel" (fim da rampa)

# instrumentais (Demucs) usados em 11_robustness.py, na ordem das Tabelas XIV e XV
STEMS = OUT_DIR / "stems" / "htdemucs"
MUSIC_FILES = {
    "metal": STEMS / "Hugs" / "no_vocals.wav",  # Paledusk, HUGs
    "rock": STEMS / "LP" / "no_vocals.wav",  # Linkin Park, In the End
    "calma": STEMS / "Rosa" / "no_vocals.wav",  # Rosa Walton
}


# ---------- CMNDF ----------
def frames(x):
    n = 1 + (len(x) - FRAME) // HOP
    idx = np.arange(FRAME)[None, :] + HOP * np.arange(n)[:, None]
    return x[idx]


def cmndf_min(fr):
    """Minimo de d'(tau) na faixa 65-1000 Hz, por quadro. fr: (n, FRAME)."""
    n = fr.shape[0]
    nfft = 2048
    seg = fr[:, :W]
    cc = np.fft.irfft(np.conj(np.fft.rfft(seg, nfft)) * np.fft.rfft(fr, nfft), nfft)[
        :, : TAU_MAX + 1
    ]
    cs = np.concatenate([np.zeros((n, 1)), np.cumsum(fr**2, axis=1)], axis=1)
    taus = np.arange(TAU_MAX + 1)
    e_tau = cs[:, taus + W] - cs[:, taus]
    e0 = cs[:, W : W + 1]
    d = e0 + e_tau - 2 * cc
    d[:, 0] = 0
    csum = np.cumsum(d[:, 1:], axis=1)
    dp = np.ones_like(d)
    dp[:, 1:] = d[:, 1:] * np.arange(1, TAU_MAX + 1)[None, :] / np.maximum(csum, 1e-12)
    return dp[:, TAU_MIN : TAU_MAX + 1].min(axis=1)


def window_features(x):
    """Duas pontuacoes por janela de 1 s (maior = mais limpa)."""
    c = cmndf_min(frames(x.astype(np.float64)))
    return {
        "frac_conf": float((c < CONF_THR).mean()),  # fracao de quadros confiaveis
        "neg_median": float(-np.median(c)),  # -mediana da confianca
    }


def features_matrix(X):
    f = [window_features(x) for x in X]
    return {k: np.array([d[k] for d in f]) for k in f[0]}


# ---------- degradacoes (mesmos parametros de 11_robustness.py) ----------
def rms(x):
    return float(np.sqrt(np.mean(np.square(x)))) + 1e-12


def rms_norm(
    x, target=TARGET_RMS
):  # mesma renormalizacao por janela do 03_preprocess.py
    return x * (target / rms(x))


def pink(n, rng):
    """Ruido rosa de RMS unitario (mesma geracao do 11_robustness.py)."""
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.arange(len(spec), dtype=np.float64)
    f[0] = 1
    y = np.fft.irfft(spec / np.sqrt(f), n)
    return y / (y.std() + 1e-12)


def mix(x, noise, snr_db):
    return x + noise * (rms(x) / (rms(noise) * 10 ** (snr_db / 20)))


SOS_MIC = butter(4, [200, 4000], btype="band", fs=SR, output="sos")


def bad_mic(x):
    return (
        np.tanh(3.0 * sosfilt(SOS_MIC, x)) / 3.0
    )  # mesma saturacao do 11_robustness.py


def degrade(X, kind, snr=None, music=None, seed=SEED):
    rng = np.random.default_rng(seed)
    out = np.empty_like(X)
    for i, x in enumerate(X):
        if kind == "mic":
            y = bad_mic(x)
        elif kind == "pink":
            y = mix(x, pink(len(x), rng), snr)
        elif kind == "music":  # music: array 1-D do instrumental (Demucs), 16 kHz
            seg = None
            for _ in range(5):  # evita trechos silenciosos da musica
                s = int(rng.integers(0, max(1, len(music) - len(x))))
                cand = music[s : s + len(x)]
                if len(cand) == len(x) and rms(cand) > 1e-4:
                    seg = cand
                    break
            if seg is None:
                raise RuntimeError(
                    "instrumental curto demais (ou silencioso) para janelas de 1 s"
                )
            y = mix(x, seg, snr)
        else:
            raise ValueError(f"degradacao desconhecida: {kind}")
        out[i] = rms_norm(y)  # renormaliza, como no uso real
    return out


# ---------- avaliacao ----------
def best_threshold(score, y):
    """Limiar que maximiza acuracia balanceada no treino. y: 1 = distorcida. Prediz limpa se score > t."""
    cand = np.unique(np.quantile(score, np.linspace(0.01, 0.99, 197)))
    best, bt = -1, cand[0]
    for t in cand:
        pred_clean = score > t
        r_clean = pred_clean[y == 0].mean()
        r_dist = (~pred_clean)[y == 1].mean()
        ba = (r_clean + r_dist) / 2
        if ba > best:
            best, bt = ba, t
    return bt


def metrics(score, y, t):
    pred_clean = score > t
    r_clean = pred_clean[y == 0].mean()
    r_dist = (~pred_clean)[y == 1].mean()
    return (r_clean + r_dist) / 2, r_clean, r_dist


def _load_music() -> dict[str, np.ndarray]:
    """Instrumentais do Demucs (16 kHz mono), como em 11_robustness.py."""
    import librosa

    music = {}
    for name, path in MUSIC_FILES.items():
        if not path.exists():
            raise SystemExit(
                f"instrumental nao encontrado: {path}\n"
                "rode 12_reference_vocal.py para gerar os stems (ou passe --no-music)"
            )
        y, _ = librosa.load(path, sr=SR, mono=True)
        music[name] = y.astype(np.float32)
        print(f"musica '{name}': {path.name} ({len(y) / SR:.0f} s)")
    return music


def _cache_ok(meta: pd.DataFrame, X: np.ndarray, n: int = 3) -> bool:
    """Confere algumas linhas do cache contra o log-Mel de X.npy (detecta cache desalinhado)."""
    mel_path = OUT_DIR / "X.npy"
    if not mel_path.exists():  # sem referencia: confia no cache
        return True
    import librosa

    pre = _load_preprocess()
    mel = np.load(mel_path, mmap_mode="r")
    rng = np.random.default_rng(SEED)
    for idx in rng.choice(len(meta), n, replace=False):
        fn, s = meta.at[idx, "file_name"], meta.at[idx, "start_s"]
        wav, _ = librosa.load(AUDIO_DIR / fn, sr=SR, mono=True)
        win = {round(t, 2): w for t, w in pre.windows(wav)}
        diff = np.abs(pre.logmel(win[round(s, 2)]) - mel[idx]).max()
        if diff > 0.05:
            print(
                f"cache desalinhado em {fn} ({s} s): diferenca {diff:.2f} no log-Mel; regerando"
            )
            return False
    return True


def load_windows(
    cache: Path = OUT_DIR / "windows_wave.npy",
    use_cache: bool = True,
    max_windows: int | None = None,
    music: bool = True,
):
    """
    Devolve
      X      (N, 16000) float32  janelas de 1 s ja normalizadas (waveform, nao log-Mel)
      y      (N,)       0 = limpa, 1 = distorcida
      fold   (N,)       0..4, o MESMO fold por cantor dos outros experimentos (semente 42)
      music  dict nome -> array 1-D 16 kHz do instrumental (metal, rock, calma)

    X.npy guarda o log-Mel, entao as janelas de waveform sao refeitas a partir do audio
    com o mesmo codigo do 03_preprocess.py (`windows()`) e cacheadas em float16
    (outputs/windows_wave.npy), para as rodadas seguintes nao relerem os 1.068 arquivos.
    """
    meta = pd.read_csv(OUT_DIR / "windows.csv")[["file_name", "ybin", "start_s"]]
    sp = pd.read_csv(OUT_DIR / "splits.csv")[["file_name", "fold_singer"]]
    meta = meta.merge(sp, on="file_name", how="left")
    if meta["fold_singer"].isna().any():
        raise SystemExit("splits.csv nao cobre todos os arquivos: rode 04_splits.py")

    if use_cache and cache.exists():
        X = np.load(cache)
        if len(X) != len(meta):
            print(
                f"cache com {len(X)} janelas != {len(meta)} de windows.csv; regerando"
            )
            X = None
        elif not _cache_ok(meta, X):
            X = None
        else:
            print(f"janelas carregadas do cache: {cache.name} {X.shape}")
    else:
        X = None

    if X is None:
        import librosa
        from tqdm import tqdm

        pre = _load_preprocess()
        X = np.empty((len(meta), SR), dtype=np.float16)
        # preenche pelo indice da linha: a ordem do groupby nao e a de windows.csv
        for fn, grp in tqdm(meta.groupby("file_name"), desc="audio -> janelas"):
            wav, _ = librosa.load(AUDIO_DIR / fn, sr=SR, mono=True)
            win = {round(s, 2): w for s, w in pre.windows(wav)}
            for idx, s in zip(grp.index, grp["start_s"]):
                X[idx] = win[round(s, 2)].astype(np.float16)
        np.save(cache, X)
        print(f"cache salvo: {cache} {X.shape} ({X.nbytes / 1e6:.0f} MB)")

    y = meta["ybin"].to_numpy().astype(np.int64)
    fold = meta["fold_singer"].to_numpy().astype(np.int64)
    musics = _load_music() if music else {}

    if max_windows and len(X) > max_windows:  # teste rapido: subamostra aleatoria
        rng = np.random.default_rng(SEED)
        keep = np.sort(rng.choice(len(X), max_windows, replace=False))
        X, y, fold = X[keep], y[keep], fold[keep]
        print(f"subamostra de {max_windows} janelas")

    return X.astype(np.float32), y, fold, musics


def _load_preprocess():
    """Importa 03_preprocess.py (nome comecando com digito) para reusar windows()."""
    import importlib.util

    path = Path(__file__).parent / "03_preprocess.py"
    spec = importlib.util.spec_from_file_location("pre03_cmndf", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(a):
    X, y, fold, music = load_windows(
        use_cache=not a.no_cache, max_windows=a.max_windows, music=not a.no_music
    )
    conditions = [("Limpo", None, None, None), ("Microfone ruim", "mic", None, None)]
    for snr in (20, 10, 0):
        conditions.append((f"Ruido rosa, {snr} dB", "pink", snr, None))
    for name in ("metal", "rock", "calma"):
        if name not in music:
            continue
        for snr in (20, 10, 0):
            conditions.append(
                (f"{name.capitalize()}, {snr} dB", "music", snr, music[name])
            )

    # feats limpas por janela (para escolher limiar no treino)
    feats_clean = features_matrix(X)
    folds = sorted(set(fold.tolist()))
    if a.folds:
        folds = [k for k in folds if k in a.folds]
        if not folds:
            raise SystemExit(f"folds disponiveis: {sorted(set(fold.tolist()))}")
    rows = []
    for label, kind, snr, mus in conditions:
        res = {m: [] for m in feats_clean}
        for k in folds:
            tr, te = fold != k, fold == k
            Xte = X[te] if kind is None else degrade(X[te], kind, snr, mus)
            fte = feats_clean if kind is None else features_matrix(Xte)
            for m in feats_clean:
                t = best_threshold(
                    feats_clean[m][tr], y[tr]
                )  # limiar so do treino limpo
                s = fte[m] if kind is not None else feats_clean[m][te]
                res[m].append((*metrics(s, y[te], t), t))
        for m, v in res.items():
            v = np.array(v)
            rows.append(
                (label, m, *v.mean(0), v[:, 0].std(ddof=1) if len(v) > 1 else 0.0)
            )
            print(
                f"{label:20s} {m:11s} BA={v[:, 0].mean():.3f}±{v[:, 0].std(ddof=1) if len(v) > 1 else 0:.3f} "
                f"recall limpa/dist={v[:, 1].mean():.3f}/{v[:, 2].mean():.3f} "
                f"(limiar medio {v[:, 3].mean():.3f})"
            )
    OUT_DIR.mkdir(exist_ok=True)
    # rodada parcial (teste rapido) nao sobrescreve o resultado completo
    parcial = bool(a.folds or a.max_windows or a.no_music)
    out = OUT_DIR / ("cmndf_baseline_teste.csv" if parcial else "cmndf_baseline.csv")
    np.savetxt(
        out,
        np.array(rows, dtype=object),
        fmt="%s",
        delimiter=";",
        header="condicao;feature;BA;recall_limpa;recall_dist;limiar;BA_std",
    )
    print("\nsalvo em", out)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--folds", type=int, nargs="*", help="subconjunto de folds (padrao: todos)"
    )
    p.add_argument(
        "--max-windows", type=int, help="subamostra de janelas (teste rapido)"
    )
    p.add_argument(
        "--no-cache", action="store_true", help="regerar as janelas de waveform"
    )
    p.add_argument(
        "--no-music", action="store_true", help="pular as condicoes com instrumental"
    )
    main(p.parse_args())
