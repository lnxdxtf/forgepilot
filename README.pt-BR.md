# ForgePilot — AI Development Framework for Unreal Engine

[English](README.md) · **Português (Brasil)**

Plugin de servidor para OpenCode V2. A versão 0.1.0 instala um ponto de entrada global e prepara cada projeto Unreal sob demanda.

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
Repetir o comando sem perfil conserva o perfil anterior. Arquivos de agentes e comandos existentes prevalecem.

| Comando local | Agente inicial | Uso |
| --- | --- | --- |
| `/ue` | producer · DeepSeek V4.1 Flash | Implementação |
| `/ue-design` | director · GPT-6.3 Astra | Direção criativa |
| `/ue-status` | producer · DeepSeek V4.1 Flash | Estado do projeto |

Configure os provedores `opencode-go` e `openai` para usar esses modelos ou personalize `.opencode/agents/`.
O roteamento nesta versão é manual, por comando.

## Verificação

`bun run check` valida os tipos. `bun test` usa projetos temporários; o teste de integração real é pulado quando Lore não está disponível.
