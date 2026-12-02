# Relatório de alinhamento — Hear Me Out Karaoke

## Decisões de produto adotadas
- **Músicas:** links externos de provedores compatíveis. O servidor registra o endereço e os metadados disponíveis, sem manter catálogo próprio de arquivos musicais.
- **Partidas:** modo simultâneo e modo por turnos, ambos como funcionalidades a implementar no TCC II.
- **Score:** será implementado e avaliado no TCC II; não é contribuição validada do TCC I.
- **Escopo:** MVP com dois participantes como prioridade. Expansão para seis, réplicas, migração automática de host e escalabilidade são objetivos desejáveis, condicionados ao prazo.

## Alterações no relatório
1. Objetivo geral e escopo alinhados a links externos, dois modos de partida e MVP de dois participantes.
2. Registro de links externos diferenciado de catálogo próprio de arquivos.
3. Limitações dos players externos explicitadas: reprodução, pausa, retomada, busca temporal, BPM, tonalidade e acesso ao áudio.
4. Risco de vazamento da música externa para o microfone incluído; uso de fones recomendado, mas não tratado como solução comprovada.
5. Score descrito como proposta para o TCC II: componentes P, V e R em escala de 0 a 100 e pesos iguais como baseline experimental inicial, ainda não calibrada ou validada.
6. Critério de pitch sem referência vocal descrito como hipótese a validar: compatibilidade com tonalidade/escala inferida do acompanhamento, quando disponível e confiável.
7. Cronograma ajustado para integrar ONNX, concluir MVP de dois participantes, integrar fontes externas, sincronizar reprodução, implementar score e realizar avaliação humana.
8. Mantidas as ressalvas do TCC I sobre seleção da CNN pelos folds de teste, amostra humana pequena, robustez sintética e ausência de testes formais.

## Alterações na apresentação
- Objetivos e introdução ajustados ao escopo escolhido.
- Arquitetura distingue o MVP P2P executado da demonstração ONNX independente.
- Fluxo de pontuação esclarece que a integração ainda será feita.
- Fórmula inicial do score e escalas dos componentes apresentadas como baseline, sem alegar calibração.
- Glossário resumido incluído para F0, YIN, CMNDF, RMS, onset, WebRTC, Log-Mel, CNN, ONNX, WASM, JWT, NAT, STUN/TURN, P2P, SFU, BPM e BA.
- Estratégia de validação, riscos, cronograma e conclusões alinhados ao MVP.

## Pendências que exigem trabalho no TCC II
1. Escolher e testar provedores externos específicos, verificando termos de uso e recursos técnicos.
2. Confirmar se cada player permite controle temporal suficiente para sincronização.
3. Integrar captura e inferência ONNX à sala multiplayer.
4. Definir operacionalmente a nota correta sem faixa vocal de referência.
5. Especificar limites de volume e ritmo e calibrar pesos com protocolo humano maior.
6. Medir vazamento do acompanhamento no microfone e avaliar uso de fones e alternativas técnicas.
7. Definir protocolo de avaliação humana com mais gravações e avaliadores.
8. Executar testes unitários, de integração, desempenho, rede e usabilidade.
9. Avaliar a dificuldade específica do modo simultâneo.
10. Só expandir para seis participantes, réplicas, migração de host ou SFU se o MVP e o prazo permitirem.

## Validação dos arquivos
- `main.tex` compilado com `latexmk -pdf`.
- PDF do relatório gerado com 14 páginas.
- Apresentação exportada para PDF para conferência.
- A validação realizada cobre compilação e revisão textual; não substitui testes funcionais dos provedores, do código ou da aplicação.

## Ressalva para a apresentação à banca
A fórmula `S = (P + V + R)/3`, com cada componente em escala de 0 a 100, é apenas uma baseline de implementação. Não deve ser descrita como fórmula final, pesos calibrados ou métrica validada.
