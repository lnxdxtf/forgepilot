import { initialize } from "./installer"

const [, , directory, profile] = process.argv
if (!directory) throw new Error("Uso: bun run init-project <pasta> [perfil]")
console.log(initialize(directory, profile))
