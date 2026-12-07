import { readFileSync } from "fs"
import path from "path"

import { configManager } from "@medusajs/framework/config"

const PACKAGE_NAME = "medusa-plugin-omnibus"

/** The package a plugin entry of `medusa-config` resolves to: a name or a path. */
function packageNameOf(resolve: string, baseDir: string): string | null {
  if (!resolve.startsWith(".") && !path.isAbsolute(resolve)) return resolve
  try {
    const file = path.join(path.resolve(baseDir, resolve), "package.json")
    const name: unknown = JSON.parse(readFileSync(file, "utf8")).name
    return typeof name === "string" ? name : null
  } catch {
    return null
  }
}

/**
 * The options of this plugin in `medusa-config`, for code that runs before
 * the module can be resolved, such as a job's config. Undefined when the
 * config is not loaded or does not list the plugin.
 */
export function configuredPluginOptions(): unknown {
  try {
    const { config, baseDir } = configManager
    for (const plugin of config.plugins ?? []) {
      const entry = typeof plugin === "string" ? { resolve: plugin, options: undefined } : plugin
      if (packageNameOf(entry.resolve, baseDir) === PACKAGE_NAME) return entry.options
    }
  } catch {
    // Config not loaded.
  }
  return undefined
}
