// Runs an upload in a plain Node.js process, outside of Jest.
// Jest runs tests in a separate realm, where `instanceof` checks against
// Node.js objects (Buffer, streams) behave differently than in real use.
// Usage: node upload-child.js <baseUrl> <buffer|stream|path>
const fs = require('fs')
const path = require('path')
const { PassThrough } = require('stream')
const Kraken = require('../../')

const [baseUrl, kind] = process.argv.slice(2)
const imagePath = path.join(__dirname, 'images', 'image.gif')

const kraken = new Kraken('key', 'secret')
kraken.api = new Kraken.KrakenApiList(baseUrl)

let file
if (kind === 'buffer') {
    file = fs.readFileSync(imagePath)
} else if (kind === 'stream') {
    file = new PassThrough()
    file.end(fs.readFileSync(imagePath))
} else {
    file = imagePath
}

kraken.upload({ file, wait: true }).then(
    (res) => process.stdout.write(JSON.stringify({ resolved: res })),
    (res) => process.stdout.write(JSON.stringify({ rejected: res.error }))
)
