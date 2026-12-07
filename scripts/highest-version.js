// Prints the highest stable version from `npm view <package>@<range> version --json`,
// which gives one version as a string or several as an array in publish order.
const input = JSON.parse(require("fs").readFileSync(0, "utf8"))
const versions = (Array.isArray(input) ? input : [input]).filter((v) => /^\d+\.\d+\.\d+$/.test(v))
const parts = (version) => version.split(".").map(Number)
versions.sort((a, b) => {
  const [x, y] = [parts(a), parts(b)]
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
})
if (versions.length === 0) {
  console.error("no stable version found")
  process.exit(1)
}
console.log(versions[versions.length - 1])
