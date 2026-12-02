"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createRoom, extractCode, getRoom } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setBusy("create");
    setError(null);
    try {
      const room = await createRoom();
      router.push(`/room/${room.code}`);
    } catch {
      setError("Não foi possível criar a sala. O servidor está rodando?");
      setBusy(null);
    }
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const normalized = extractCode(code);
    if (!normalized) return;
    setBusy("join");
    setError(null);
    try {
      const room = await getRoom(normalized);
      if (!room) setError("Sala não encontrada.");
      else if (room.full) setError("A sala está cheia.");
      else return router.push(`/room/${room.code}`);
    } catch {
      setError("Não foi possível consultar a sala. O servidor está rodando?");
    }
    setBusy(null);
  }

  return (
    <>
      <h1>Voice Room</h1>
      <p className="sub">Converse por voz em tempo real, direto entre navegadores (WebRTC P2P).</p>

      <section className="card">
        <h2>Nova sala</h2>
        <button onClick={handleCreate} disabled={busy !== null}>
          {busy === "create" ? "Criando…" : "Criar sala"}
        </button>

        <div className="divider">ou</div>

        <h2>Entrar por código ou link</h2>
        <form className="row" onSubmit={handleJoin}>
          <input
            className="code"
            placeholder="ABC123 ou cole o link"
            value={code}
            onChange={(e) => setCode(extractCode(e.target.value))}
            aria-label="Código da sala"
          />
          <button type="submit" disabled={busy !== null || code.length < 6}>
            {busy === "join" ? "Verificando…" : "Entrar"}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>
    </>
  );
}
