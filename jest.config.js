const { loadEnv } = require("@medusajs/framework/utils")

loadEnv("test", process.cwd())

const testMatchByType = {
  unit: ["<rootDir>/unit-tests/**/*.spec.ts"],
  "integration:modules": ["<rootDir>/integration-tests/modules/**/*.spec.ts"],
  "integration:http": ["<rootDir>/integration-tests/http/**/*.spec.ts"],
}

module.exports = {
  transform: {
    "^.+\\.[jt]s$": [
      "@swc/jest",
      {
        jsc: {
          parser: { syntax: "typescript", decorators: true },
          target: "es2021",
        },
      },
    ],
  },
  testEnvironment: "node",
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["<rootDir>/.medusa/", "<rootDir>/dist/"],
  testMatch: testMatchByType[process.env.TEST_TYPE] ?? testMatchByType.unit,
  setupFiles: ["<rootDir>/integration-tests/setup.js"],
}
