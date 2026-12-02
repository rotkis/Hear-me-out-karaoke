Hear Me Out Karaoke — artigo do TCC I

Arquivos de entrega:
- main.pdf: versão compilada, 13 páginas.
- main.tex: fonte do artigo.
- referencias.bib: referências.
- tcc.cls: classe institucional FEI.
- build/: arquivos auxiliares da compilação.

O título descreve o MVP e as análises exploratórias sem sugerir que o score já esteja integrado. O artigo remove o piloto de avaliação humana e registra como plano do TCC II a seleção independente da CNN e da baseline CMNDF, as medições de sincronização em dispositivos reais e a validação técnica do score com sinais controlados.

Compilação recomendada a partir desta pasta: latexmk -pdf -auxdir=build main.tex
