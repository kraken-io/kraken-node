const http = require('http')

/**
 * Local HTTP server that stands in for the Kraken.io API in unit tests.
 * Every request is recorded; the response is decided by `server.reply`.
 */
function createServer() {
    const state = {
        requests: [],
        // Default reply: a successful Kraken response
        reply: (req, res) => sendJson(res, 200, { success: true })
    }

    const server = http.createServer((req, res) => {
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.on('end', () => {
            const record = {
                method: req.method,
                url: req.url,
                headers: req.headers,
                body: Buffer.concat(chunks)
            }
            state.requests.push(record)
            state.reply(record, res)
        })
    })

    return {
        state,
        start: () =>
            new Promise((resolve) => {
                server.listen(0, '127.0.0.1', () => {
                    resolve(`http://127.0.0.1:${server.address().port}`)
                })
            }),
        stop: () => new Promise((resolve) => server.close(resolve)),
        lastRequest: () => state.requests[state.requests.length - 1]
    }
}

function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
}

module.exports = { createServer, sendJson }
