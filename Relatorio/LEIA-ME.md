# Relatório do TCC I — Hear Me Out Karaoke

## Entrega atual

`1_artigo_final_revisado/` contém a versão atual do artigo. O PDF tem 13 páginas e foi compilado sem erros.

- `main.pdf`: relatório para leitura e envio.
- `main.tex`: fonte do artigo.
- `referencias.bib` e `tcc.cls`: referências e classe institucional.
- `README.txt`: resumo das revisões.
- `build/`: arquivos auxiliares da última compilação.

Para recompilar mantendo os arquivos auxiliares em `build/`, execute nessa pasta:

```sh
latexmk -pdf -auxdir=build main.tex
```

## Apresentação

`2_apresentacao_final/apresentacao_design_revisada.pptx` e `apresentacao_design_revisada.pdf` são as versões para a banca, feitas a partir da apresentação com o design mais recente e alinhadas ao relatório. Os arquivos anteriores foram mantidos.

## Histórico

`3_versoes_anteriores/` guarda versões antigas do artigo, materiais recebidos e arquivos ZIP. A antiga pasta `1_artigo_final` foi movida para `1_artigo_final_versao_anterior/documentos/`; seus arquivos de compilação estão em `artefatos_compilacao/1_artigo_final/`. O ZIP da versão revisada anterior está em `zips/` com a data no nome.
