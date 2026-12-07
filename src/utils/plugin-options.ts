import { readFileSync } from "fs"
import path from "path"

import { configManager } from "@medusajs/framework/config"
import { logger } from "@medusajs/framework/logger"

const PACKAGE_NAME = "medusa-plugin-omnibus"

/**
 * The package name of a plugin entry of `medusa-config`, read from its
 * package.json like Medusa does, so an alias or a path resolves too.
 */
function packageNameOf(resolve: string, baseDir: string): string | null {
  try {
    const file =
      resolve.startsWith(".") || path.isAbsolute(resolve)
        ? path.join(path.resolve(baseDir, resolve), "package.json")
        : require.resolve(`${resolve}/package.json`, { paths: [baseDir] })
    const name: unknown = JSON.parse(readFileSync(file, "utf8")).name
    return typeof name === "string" ? name : null
  } catch {
    return null
  }
}

/**
 * The options of this plugin in `medusa-config`, for code that runs before
 * the module can be resolved, such as a job's config. Undefined, with a
 * warning, when the config is not loaded or does not list the plugin.
 */
export function configuredPluginOptions(): unknown {
  try {
    const { config, baseDir } = configManager
    for (const plugin of config.plugins ?? []) {
      const entry = typeof plugin === "string" ? { resolve: plugin, options: undefined } : plugin
      if (packageNameOf(entry.resolve, baseDir) === PACKAGE_NAME) return entry.options
    }
  } catch {
    // Config not loaded: warned below.
  }
  logger.warn(`${PACKAGE_NAME}: could not read its options from medusa-config, using the defaults`)
  return undefined
}
