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

Use `/ue-story` para escrever em conjunto, `/ue-lore` para desenvolver o mundo e verificar a continuidade ou `/ue-story-review` para uma crítica da experiência solo e multiplayer. Os três comandos selecionam o `narrative-director` com GPT-6.3 Astra High na sessão atual. Continue conversando ou use `/ue` para voltar ao Producer.

O diretor narrativo consulta documentos relevantes e decisões aprovadas, distingue fatos canônicos de propostas e interpreta referências visuais. Ele trabalha na conversa, com edição de arquivos, shell e delegação desativados. Peça ao Producer para salvar um rascunho separado. O `/ue` também pode delegar uma questão narrativa dentro do orçamento premium compartilhado. `bun run smoke --story` testa uma crítica real do Astra em um cenário fictício temporário e consome tokens.

### Reaproveitamento e criação nativa

O ForgePilot prioriza assets do projeto, packs da sua biblioteca Fab e fontes externas que você indicar. Coloque arquivos baixados em `SourceAssets/<pack>/` e rode `/ue-sync`. O índice pesquisa caminhos, não o conteúdo das malhas. Para acessar a biblioteca Fab, entre na sua conta pelo editor e conecte o Unreal MCP ao projeto correto.

| Comando | Fluxo do Producer |
| --- | --- |
| `/ue-doctor` | Solicita ao agente uma verificação do editor, Fab, Python e ferramentas disponíveis. |
| `/ue-assets Procure paredes de concreto na minha biblioteca Fab` | Pesquisa sem importar. Peça o download ou a importação de um item específico em seguida. |
| `/ue-generate Construa um banco modular a partir desta imagem` | O Astra interpreta a referência. O DeepSeek implementa a geometria com ferramentas nativas e scripts Python reutilizáveis. |
| `/ue-lookdev` | Define direção visual e uma receita de materiais. |
| `/ue-match` | Compara referência e viewport, depois ajusta iluminação e materiais. |
| `/ue-animate` | Reutiliza animações, adapta movimentos ao esqueleto ou cria animações com ferramentas nativas. |

Esses fluxos usam agentes e dispensam provedores adicionais e ComfyUI. Uma única vista não determina a geometria oculta nem a escala exata. O Artist deve identificar o que estimou. Guided Animation e Kimodo são opcionais e somente locais.

Para tarefas com várias etapas, use `/ue` e descreva o resultado. O Producer é orientado a salvar um plano, delegar etapas delimitadas e registrar o progresso após cada uma. Use `/ue-plan` se quiser revisar o plano antes e depois passe o plano aprovado ao `/ue`.

Se o OpenCode desativar as ferramentas por limite de passos, envie `/ue-resume` na **mesma sessão**. O novo turno reaproveita o plano, o progresso salvo e o saldo de consultas premium da tarefa ativa. O agente precisa verificar o que aconteceu desde o último registro. Comandos diretos de especialistas não criam um fluxo do Producer.

### Referências de arte

Anexe uma imagem PNG, JPEG ou WebP no campo de mensagem do OpenCode e digite `/ue Use esta imagem como referência de iluminação para a praça.` O Producer recebe os IDs e pede ao Artist com Astra que interprete os originais. Para conversar diretamente com o Astra, anexe a imagem ao `/ue-design`. Você pode enviar várias imagens na ordem desejada, até 20 MiB no total por pedido.

O ForgePilot salva os originais em `.opencode/unreal/references/`, identificados pelo conteúdo. Use `/ue-refs` para listar os IDs. Depois, mesmo em outra sessão, use `/ue Use ref:0123456789ab para a iluminação` com um ID real. Um novo pedido sem anexos ou IDs não seleciona automaticamente a referência anterior. Para avaliar a cena produzida, ainda é necessária uma captura do viewport.

| Comando local | Agente inicial | Uso |
| --- | --- | --- |
| `/ue` | producer · DeepSeek V4.1 Flash | Implementação |
| `/ue-design` | director · GPT-6.3 Astra | Direção criativa |
| `/ue-status` | producer · DeepSeek V4.1 Flash | Estado do projeto |
| `/ue-resume` | producer · DeepSeek | Retomar uma tarefa ativa nesta sessão |
| `/ue-plan`, `/ue-audit` | architect · Astra | Arquitetura e inspeção |
| `/ue-review` | director · Astra | Revisar evidências e pedir ajustes |
| `/ue-build`, `/ue-tool` | builder, technician · DeepSeek | Integração e automação do editor |
| `/ue-fix`, `/ue-optimize` | engineer · DeepSeek | Correções e análise de desempenho |
| `/ue-test` | tester · DeepSeek | Verificação |

Configure os provedores `opencode-go` e `openai`. Para alterar um modelo, atualize o agente e os comandos associados. O producer pode delegar aos especialistas da tabela e também ao designer, artist e blueprinter. O director pode delegar a implementação ao producer.

O `/ue` classifica a tarefa. Cada fluxo ativo tem um limite de delegações para designer, artist, architect e narrative-director: **simples 0, técnica 1, criativa 2 e estrutural 3**. Novas consultas ao mesmo especialista também contam. O limite é de chamadas, não de gastos. Comandos diretos com Astra e turnos dentro da sessão de um especialista são separados. Para trabalho visual, os agentes pedem capturas comparáveis do viewport e param após três rodadas ou ao esgotar o orçamento. Operar o editor exige uma integração Unreal funcional.

## Utilitários locais

- `/ue-sync` reconstrói `.opencode/unreal/registry.json` com os caminhos dos arquivos do projeto.
- `/ue-metrics` mostra estatísticas dos fluxos e contadores acumulados da sessão e de até 100 sessões filhas diretas. Modelos sem preço informado podem aparecer com custo zero.
- `/ue-vcs` consulta Git ou Lore. `/ue-branch <nome>` cria uma branch local. `/ue-checkpoint <mensagem>` registra as alterações já preparadas para commit. `/ue-recovery` mostra o histórico e instruções de recuperação manual.
- `.opencode/unreal/workflows/` guarda registros e aprendizados. Registre decisões aprovadas em `.opencode/unreal/memory/DECISIONS.md`.

## Verificação

`bun run check` valida os tipos. `bun test` usa projetos temporários; o teste de integração real é pulado quando Lore não está disponível.
Com o plugin registrado globalmente e o Lore instalado, `bun run smoke` testa o serviço OpenCode em um projeto temporário.
`bun run smoke --live` também usa o provedor DeepSeek configurado para uma delegação do producer ao tester. Isso consome tokens. O teste usa um descritor mínimo, sem executar o editor da Unreal.
`bun run smoke --visual` usa DeepSeek e Astra para identificar as cores de uma imagem gerada sem mencioná-las no pedido.

Para comparar medições, rode `bun run compare results.jsonl`. Consulte o [protocolo de benchmark](docs/BENCHMARK.md).
