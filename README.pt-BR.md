# ForgePilot — AI Development Framework for Unreal Engine

[English](README.md) · **Português (Brasil)**

O ForgePilot é um plugin de servidor do OpenCode V2 para projetos Unreal. Use `/ue` para implementação e `/ue-design` para direção criativa. Cada comando seleciona seu próprio modelo.

## Instalação local

Com Bun e OpenCode 2.5.1, execute `bun install --frozen-lockfile` no clone.
Adicione o caminho absoluto da pasta do clone à lista `plugins` de `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["C:/dev/forgepilot"]
}
```

Abra a raiz de um projeto com um único `.uproject` e execute `/unreal-init laboratory`.
Perfis: `prototype` (padrão inicial), `laboratory` (reuso) e `production`.
Para chamar o mesmo instalador fora do OpenCode, na pasta do clone:

```sh
bun run init-project "D:/Unreal Projects/MyGame" laboratory
```

O instalador detecta `.lore` ou `.git` na raiz ou nos ancestrais. Na ausência dos dois,
requer o CLI `lore` no PATH e executa `lore repository create --offline --non-interactive`.
Cria `.loreignore` na raiz Lore se ausente. Não faz commit nem push.

O manifesto `.opencode/unreal/project.json` guarda versão, perfil, descritor, engine, indicador de C++ e provedor.
Para migrar da versão 0.1.0 ou 0.9.x, use `/ue-update` ou repita `/unreal-init` sem perfil. Ambos mantêm o perfil atual e atualizam os arquivos originais a partir do plugin instalado. Arquivos personalizados são listados e preservados. Esses comandos não baixam uma nova versão do plugin.

## Trabalhando com os agentes

### Direção narrativa

Use `/ue-story` para escrever em conjunto, `/ue-lore` para desenvolver o mundo e verificar a continuidade ou `/ue-story-review` para uma crítica da experiência solo e multiplayer. Os três comandos selecionam o `narrative-director` com GPT-6.3 Astra High na sessão atual. Continue conversando ou use `/ue` para voltar ao Director.

O diretor narrativo verifica o cânone e as referências visuais. Edição direta e shell estão desativados. As instruções limitam a delegação a pesquisas de leitura. Use `/ue` para salvar um rascunho separado. `bun run smoke --story` testa uma crítica real do Astra em um cenário fictício temporário e consome tokens.

### Reaproveitamento e criação nativa

O ForgePilot prioriza assets do projeto, packs da sua biblioteca Fab e fontes externas que você indicar. Coloque arquivos baixados em `SourceAssets/<pack>/` e rode `/ue-sync`. O índice pesquisa caminhos, não o conteúdo das malhas. Para acessar a biblioteca Fab, entre na sua conta pelo editor e conecte o Unreal MCP ao projeto correto.

| Comando | Fluxo do Director |
| --- | --- |
| `/ue-doctor` | Solicita ao agente uma verificação do editor, Fab, Python e ferramentas disponíveis. |
| `/ue-assets Procure paredes de concreto na minha biblioteca Fab` | Pesquisa sem importar. Peça o download ou a importação de um item específico em seguida. |
| `/ue-generate Construa um banco modular a partir desta imagem` | O Astra interpreta a referência. O DeepSeek implementa a geometria com ferramentas nativas e scripts Python reutilizáveis. |
| `/ue-lookdev` | Define direção visual e uma receita de materiais. |
| `/ue-match` | Compara referência e viewport, depois ajusta iluminação e materiais. |
| `/ue-animate` | Reutiliza animações, adapta movimentos ao esqueleto ou cria animações com ferramentas nativas. |

Esses fluxos usam agentes e dispensam provedores adicionais e ComfyUI. Uma única vista não determina a geometria oculta nem a escala exata. O Artist deve identificar o que estimou. Guided Animation e Kimodo são opcionais e somente locais.

### Entrega e revisão

Use `/ue` para o Director com Astra planejar e delegar. Use `/ue-plan` antes se quiser revisar o plano. Director, Designer, Architect, Artist e Narrative Director revisam as próprias delegações. Tarefas independentes podem rodar em paralelo. Reserve o editor para um responsável por vez; o plugin rejeita chamadas simultâneas ao Unreal MCP.

O OpenCode retoma a sessão que delegou quando recebe a entrega. Os executores enviam relatórios curtos com caminhos para as evidências. `forgepilot_review` registra aceite, correção, transferência ou bloqueio. A primeira correção volta à mesma sessão do executor. Após a segunda falha, o responsável pode transferir o contrato original e a avaliação uma única vez: Muse → Engineer com DeepSeek ou DeepSeek → Technician com Muse. Astra nunca entra como substituto. A conclusão exige aceite de todas as entregas. Consulte as revisões pendentes com `/ue-status`.

Para retomar uma tarefa interrompida do `/ue`, use `/ue-resume` na **mesma sessão**. Confira o trabalho feito desde o último registro. Comandos diretos dos executores não passam pelo fluxo do Director.

### Referências de arte

Anexe uma imagem PNG, JPEG ou WebP no campo de mensagem do OpenCode e digite `/ue Use esta imagem como referência de iluminação para a praça.` O Director recebe os IDs e pede ao Artist com Astra que interprete os originais. Para conversar diretamente com o Astra, anexe a imagem ao `/ue-design`. Você pode enviar várias imagens na ordem desejada, até 20 MiB no total por pedido.

O ForgePilot salva os originais em `.opencode/unreal/references/`, identificados pelo conteúdo. Use `/ue-refs` para listar os IDs. Depois, mesmo em outra sessão, use `/ue Use ref:0123456789ab para a iluminação` com um ID real. Um novo pedido sem anexos ou IDs não seleciona automaticamente a referência anterior. Para avaliar a cena produzida, ainda é necessária uma captura do viewport.

| Comando local | Agente inicial | Uso |
| --- | --- | --- |
| `/ue` | director · Astra | Planejamento, delegação e revisão |
| `/ue-design` | director · GPT-6.3 Astra | Direção criativa |
| `/ue-status` | producer · Muse | Estado do projeto |
| `/ue-resume` | director · Astra | Retomar uma tarefa ativa nesta sessão |
| `/ue-plan`, `/ue-audit` | architect · Astra | Arquitetura e inspeção |
| `/ue-review` | director · Astra | Revisar evidências e pedir ajustes |
| `/ue-build`, `/ue-tool` | builder, technician · Muse | Integração e automação do editor |
| `/ue-fix`, `/ue-optimize` | engineer · DeepSeek | Correções e análise de desempenho |
| `/ue-test` | tester · Muse | Verificação |

Configure os provedores `opencode-go` e `openai`. A delegação verifica o modelo configurado para cada executor. Muse Ember 1.1 cuida de operações e inventário. DeepSeek V4.1 Flash cuida de engenharia, Blueprints, geração procedural e animação. Revise os arquivos personalizados preservados após a atualização.

O `/ue` classifica a tarefa. Cada fluxo ativo tem um limite de delegações para designer, artist, architect e narrative-director: **simples 0, técnica 1, criativa 2 e estrutural 3**. Novas consultas ao mesmo especialista também contam. O limite é de chamadas, não de gastos. Comandos diretos com Astra e turnos dentro da sessão de um especialista são separados. Para trabalho visual, os agentes pedem capturas comparáveis do viewport e param após três rodadas ou ao esgotar o orçamento. Operar o editor exige uma integração Unreal funcional.

## Utilitários locais

- `/ue-sync` reconstrói `.opencode/unreal/registry.json` com os caminhos dos arquivos do projeto.
- `/ue-metrics` mostra estatísticas dos fluxos e contadores acumulados da sessão e de até 100 sessões filhas diretas. Modelos sem preço informado podem aparecer com custo zero.
- `/ue-vcs` consulta Git ou Lore. `/ue-branch <nome>` cria uma branch local. `/ue-checkpoint <mensagem>` registra as alterações já preparadas para commit. `/ue-recovery` mostra o histórico e instruções de recuperação manual.
- `.opencode/unreal/workflows/` guarda registros e aprendizados. Registre decisões aprovadas em `.opencode/unreal/memory/DECISIONS.md`.

## Verificação

`bun run check` valida os tipos. `bun test` usa projetos temporários; o teste de integração real é pulado quando Lore não está disponível.
Com o plugin registrado globalmente e o Lore instalado, `bun run smoke` testa o serviço OpenCode em um projeto temporário.
`bun run smoke --live` testa o aceite Astra → Muse. `--retry` simula dois bloqueios e transfere a tarefa ao DeepSeek. `--visual` testa a interpretação de imagens pelo Astra. Esses testes consomem tokens e usam um projeto temporário sem abrir o editor da Unreal.

Para comparar medições, rode `bun run compare results.jsonl`. Consulte o [protocolo de benchmark](docs/BENCHMARK.md).
