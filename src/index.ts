import { Plugin } from "@opencode/plugin"
import { initialize } from "./installer"

export default Plugin.define({
  id: "forgepilot",
  async setup(ctx) {
    await ctx.command.transform(editor => {
      editor.add({
        name: "unreal-init",
        description: "Inicializar ForgePilot [prototype|laboratory|production]",
        async execute({ sessionID, prompt }) {
          const text = initialize(ctx.location.directory, prompt.text)
          await ctx.session.synthetic({ sessionID, text })
        },
      })
    })
  },
})
