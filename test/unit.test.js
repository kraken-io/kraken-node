// Unit tests. They run against a local HTTP server instead of the real
// Kraken.io API, so they need no API keys and can check the exact request.
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
const { PassThrough } = require('stream')

const Kraken = require('../')
const AxiosOptions = require('../src/lib/AxiosOptions')
const KrakenApiData = require('../src/lib/KrakenApiData')
const KrakenResponse = require('../src/lib/KrakenResponse')
const KrakenUploadData = require('../src/lib/KrakenUploadData')
const packageInfo = require('../package.json')
const { createServer, sendJson } = require('./support/server')

const imagePath = path.join(__dirname, 'support', 'images', 'image.gif')
const imageData = fs.readFileSync(imagePath)
const auth = { api_key: 'test-key', api_secret: 'test-secret' }

// Read a multipart/form-data body: returns { data, file, filename }
function parseUpload(request) {
    const boundary = /boundary=(.+)$/.exec(request.headers['content-type'])[1]
    const result = {}
    const parts = request.body.toString('latin1').split(`--${boundary}`)
    for (const part of parts) {
        const headerEnd = part.indexOf('\r\n\r\n')
        if (headerEnd === -1) continue
        const head = part.slice(0, headerEnd)
        const content = part.slice(headerEnd + 4, part.length - 2)
        const name = /name="([^"]+)"/.exec(head)[1]
        if (name === 'data') {
            result.data = JSON.parse(content)
        } else {
            result.file = Buffer.from(content, 'latin1')
            result.filename = /filename="([^"]*)"/.exec(head)[1]
        }
    }
    return result
}

// Check that the body arrived complete: when the client sends a
// Content-Length, it has to match the body that was actually sent
function expectCompleteBody(request) {
    const length = request.headers['content-length']
    if (length !== undefined) {
        expect(Number(length)).toBe(request.body.length)
    }
}

describe('Kraken (unit)', () => {
    const server = createServer()
    let baseUrl = null
    let kraken = null

    beforeAll(async () => {
        baseUrl = await server.start()
    })

    afterAll(() => server.stop())

    beforeEach(() => {
        server.state.requests = []
        server.state.reply = (req, res) => sendJson(res, 200, { success: true })
        kraken = new Kraken(auth)
        kraken.api = new Kraken.KrakenApiList(baseUrl)
    })

    describe('constructor', () => {
        it('accepts an object with api_key and api_secret', () => {
            expect(new Kraken(auth).auth).toEqual(auth)
        })

        it('accepts key and secret strings', () => {
            expect(new Kraken('test-key', 'test-secret').auth).toEqual(auth)
        })

        it('accepts a KrakenAuth instance as is', () => {
            const krakenAuth = new Kraken.KrakenAuth('a', 'b')
            expect(new Kraken(krakenAuth).auth).toBe(krakenAuth)
        })

        it('uses the default API URLs', () => {
            expect(new Kraken(auth).api).toEqual({
                url: 'https://api.kraken.io/v1/url',
                upload: 'https://api.kraken.io/v1/upload',
                userStatus: 'https://api.kraken.io/user_status'
            })
        })

        it('throws without an API key', () => {
            expect(() => new Kraken()).toThrow('Please provide an API key')
        })

        it('throws with a key but no secret', () => {
            expect(() => new Kraken('test-key')).toThrow(
                'Please provide an API key and secret'
            )
        })

        it('throws with a key that is not a string or object', () => {
            expect(() => new Kraken(42, 'secret')).toThrow(
                'Please provide an API key and secret'
            )
        })
    })

    describe('userStatus()', () => {
        it('sends credentials as JSON and resolves the response', async () => {
            server.state.reply = (req, res) =>
                sendJson(res, 200, { success: true, quota_total: 100 })

            const res = await kraken.userStatus()

            expect(res).toBeInstanceOf(KrakenResponse)
            expect(res).toEqual({ success: true, quota_total: 100 })
            const request = server.lastRequest()
            expect(request.method).toBe('POST')
            expect(request.url).toBe('/user_status')
            expect(request.headers['content-type']).toMatch(
                /^application\/json/
            )
            expect(request.headers['user-agent']).toBe(
                `kraken-node/${packageInfo.version}`
            )
            expect(JSON.parse(request.body)).toEqual({ auth })
        })

        it('passes the response to the callback', (done) => {
            kraken.userStatus((err, res) => {
                expect(err).toBeNull()
                expect(res).toEqual({ success: true })
                done()
            })
        })
    })

    describe('url()', () => {
        it('sends the options with credentials', async () => {
            const options = { url: 'https://example.com/a.png', wait: true }

            const res = await kraken.url(options)

            expect(res).toEqual({ success: true })
            const request = server.lastRequest()
            expect(request.url).toBe('/v1/url')
            expect(JSON.parse(request.body)).toEqual(
                Object.assign({ auth }, options)
            )
        })

        it('passes the response to the callback', (done) => {
            kraken.url({ url: 'https://example.com/a.png' }, (err, res) => {
                expect(err).toBeNull()
                expect(res).toEqual({ success: true })
                done()
            })
        })
    })

    describe('error handling', () => {
        it('resolves with the Kraken error from a JSON error response', async () => {
            server.state.reply = (req, res) =>
                sendJson(res, 401, {
                    success: false,
                    message: 'Unknown API Key'
                })

            const res = await kraken.userStatus()

            expect(res).toBeInstanceOf(KrakenResponse)
            expect(res).toEqual({ success: false, message: 'Unknown API Key' })
        })

        it('resolves with the HTTP status when the error body is not JSON', async () => {
            server.state.reply = (req, res) => {
                res.writeHead(500, { 'Content-Type': 'text/html' })
                res.end('<html><body>Internal Server Error</body></html>')
            }

            const res = await kraken.userStatus()

            expect(res.success).toBe(false)
            expect(res.error).toMatch(/500/)
            expect(res.status).toEqual({
                code: 500,
                text: 'Internal Server Error'
            })
            expect(res.originalError).toBeInstanceOf(Error)
        })

        it('resolves with the HTTP status when the error body is empty', async () => {
            server.state.reply = (req, res) => {
                res.writeHead(503)
                res.end()
            }

            const res = await kraken.userStatus()

            expect(res.success).toBe(false)
            expect(res.status).toEqual({
                code: 503,
                text: 'Service Unavailable'
            })
        })

        it('resolves with the error when the server cannot be reached', async () => {
            const closed = createServer()
            const closedUrl = await closed.start()
            await closed.stop()
            kraken.api = new Kraken.KrakenApiList(closedUrl)

            const res = await kraken.userStatus()

            expect(res.success).toBe(false)
            expect(res.error).toMatch(/ECONNREFUSED/)
            expect(res.status).toBeUndefined()
            expect(res.originalError.code).toBe('ECONNREFUSED')
        })

        it('passes API errors to the callback as a response', (done) => {
            server.state.reply = (req, res) =>
                sendJson(res, 401, {
                    success: false,
                    message: 'Unknown API Key'
                })

            kraken.userStatus((err, res) => {
                expect(err).toBeNull()
                expect(res).toEqual({
                    success: false,
                    message: 'Unknown API Key'
                })
                done()
            })
        })
    })

    describe('upload()', () => {
        it('uploads a file from a path with its full content and name', async () => {
            const res = await kraken.upload({ file: imagePath, wait: true })

            expect(res).toEqual({ success: true })
            const request = server.lastRequest()
            expect(request.url).toBe('/v1/upload')
            expectCompleteBody(request)
            const upload = parseUpload(request)
            expect(upload.data).toEqual({ auth, wait: true })
            expect(upload.file.equals(imageData)).toBe(true)
            expect(upload.filename).toBe('image.gif')
        })

        it('uploads a file from a String object path', async () => {
            // eslint-disable-next-line no-new-wrappers
            await kraken.upload({ file: new String(imagePath) })

            const upload = parseUpload(server.lastRequest())
            expect(upload.file.equals(imageData)).toBe(true)
            expect(upload.filename).toBe('image.gif')
        })

        it('uploads a Buffer with a random file name', async () => {
            await kraken.upload({ file: imageData })

            const request = server.lastRequest()
            expectCompleteBody(request)
            const upload = parseUpload(request)
            expect(upload.file.equals(imageData)).toBe(true)
            expect(upload.filename).toMatch(/^[0-9a-f]{40}$/)
        })

        it('uploads a file stream', async () => {
            await kraken.upload({ file: fs.createReadStream(imagePath) })

            const request = server.lastRequest()
            expectCompleteBody(request)
            expect(parseUpload(request).file.equals(imageData)).toBe(true)
        })

        it('uploads a stream that is not a file stream', async () => {
            const stream = new PassThrough()
            stream.end(imageData)

            await kraken.upload({ file: stream })

            const request = server.lastRequest()
            expectCompleteBody(request)
            expect(parseUpload(request).file.equals(imageData)).toBe(true)
        })

        it('uploads an object with a path', async () => {
            await kraken.upload({ file: { path: imagePath } })

            const upload = parseUpload(server.lastRequest())
            expect(upload.file.equals(imageData)).toBe(true)
            expect(upload.filename).toBe('image.gif')
        })

        it('uploads an object with a value and a file name', async () => {
            await kraken.upload({
                file: { value: imageData, filename: 'new-name.gif' }
            })

            const upload = parseUpload(server.lastRequest())
            expect(upload.file.equals(imageData)).toBe(true)
            expect(upload.filename).toBe('new-name.gif')
        })

        it('uses form options from an object without changing them', async () => {
            const options = { filename: 'from-options.gif' }

            await kraken.upload({ file: { value: imageData, options } })

            expect(parseUpload(server.lastRequest()).filename).toBe(
                'from-options.gif'
            )
            expect(options).toEqual({ filename: 'from-options.gif' })
        })

        it('uses the length of an object as the known length', async () => {
            const stream = new PassThrough()
            stream.end(imageData)

            await kraken.upload({
                file: { value: stream, length: imageData.length }
            })

            const request = server.lastRequest()
            expect(request.headers['content-length']).toBeDefined()
            expectCompleteBody(request)
            expect(parseUpload(request).file.equals(imageData)).toBe(true)
        })

        it('passes the response to the callback', (done) => {
            kraken.upload({ file: imageData }, (err, res) => {
                expect(err).toBeNull()
                expect(res).toEqual({ success: true })
                done()
            })
        })

        it('rejects when the file path does not exist', async () => {
            await expect(
                kraken.upload({ file: 'test/support/images/missing.gif' })
            ).rejects.toHaveProperty('originalError.code', 'ENOENT')
            expect(server.state.requests).toHaveLength(0)
        })

        it('rejects when an object has no path or value', async () => {
            const res = await kraken.upload({ file: {} }).catch((e) => e)

            expect(res).toBeInstanceOf(KrakenResponse)
            expect(res.success).toBe(false)
            expect(res.error).toBe(
                'Error: Not found required option `file.path` or `file.value`'
            )
        })

        it.each([
            ['missing', undefined],
            ['null', null],
            ['a number', 42]
        ])('rejects when the file is %s', async (_, file) => {
            const res = await kraken.upload({ file }).catch((e) => e)

            expect(res.success).toBe(false)
            expect(res.error).toBe('Error: Not found required option `file`')
        })

        it('passes a file error to the callback and does not reject', async () => {
            const cb = jest.fn()

            const value = await kraken.upload({ file: {} }, cb)

            expect(cb).toHaveBeenCalledTimes(1)
            const [err, res] = cb.mock.calls[0]
            expect(res).toBeNull()
            expect(err.success).toBe(false)
            expect(err.error).toMatch(/file\.path/)
            expect(value).toBe(err)
        })
    })

    // Jest runs tests in a separate realm, which hid broken Buffer and
    // stream uploads before. These run the upload in a plain Node.js process.
    describe('upload() outside of Jest', () => {
        function runChild(kind) {
            return new Promise((resolve, reject) => {
                const script = path.join(
                    __dirname,
                    'support',
                    'upload-child.js'
                )
                execFile(
                    process.execPath,
                    [script, baseUrl, kind],
                    (err, stdout) =>
                        err ? reject(err) : resolve(JSON.parse(stdout))
                )
            })
        }

        it.each(['buffer', 'stream', 'path'])('uploads a %s', async (kind) => {
            const result = await runChild(kind)

            expect(result).toEqual({ resolved: { success: true } })
            const request = server.lastRequest()
            expectCompleteBody(request)
            expect(parseUpload(request).file.equals(imageData)).toBe(true)
        })
    })
})

describe('AxiosOptions', () => {
    it('copies the defaults', () => {
        expect(new AxiosOptions({ a: 1 })).toEqual({ a: 1 })
    })

    it('merges headers from defaults and options', () => {
        const options = new AxiosOptions(
            { a: 1, headers: { x: '1', y: '1' } },
            { b: 2, headers: { y: '2' } }
        )
        expect(options).toEqual({ a: 1, b: 2, headers: { x: '1', y: '2' } })
    })

    it('keeps headers when only the defaults have them', () => {
        const options = new AxiosOptions({ headers: { x: '1' } }, { b: 2 })
        expect(options).toEqual({ b: 2, headers: { x: '1' } })
    })

    it('adds no headers when neither side has them', () => {
        expect(new AxiosOptions({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 })
    })
})

describe('KrakenApiData', () => {
    it('serializes credentials and options to JSON', () => {
        const data = new KrakenApiData({ auth }, { wait: true })
        expect(JSON.parse(data.toJson())).toEqual({ auth, wait: true })
    })
})

describe('KrakenApiList', () => {
    it('builds URLs for custom methods', () => {
        const list = new Kraken.KrakenApiList('http://host', { a: 'v1/a' })
        expect(list).toEqual({ a: 'http://host/v1/a' })
    })
})

describe('KrakenUploadData', () => {
    it('does not send the file option inside the JSON data', () => {
        const form = new KrakenUploadData(
            { auth },
            { file: imageData, wait: true }
        )
        const body = form.getBuffer().toString('latin1')
        expect(body).toContain(JSON.stringify({ auth, wait: true }))
    })
})
