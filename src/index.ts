import { Plugin } from "@opencode/plugin"
import { setup } from "./commands"

export default Plugin.define({
  id: "forgepilot",
  setup,
})
