# Hear Me Out Karaoke — TCC I revisado

Arquivos:
- `main.tex`: relatório integral revisado.
- `referencias.bib`: referências bibliográficas.
- `tcc.cls`: classe/template institucional FEI (preservado).
- `main.pdf`: PDF compilado.
- `relatorio_de_revisao.md`: auditoria, alterações, pendências e parecer simulado.

## Compilação

No diretório deste pacote, execute:

```bash
latexmk -pdf main.tex
```

O projeto utiliza `biblatex`/Biber por meio do template fornecido. O template `tcc.cls` não foi modificado.
