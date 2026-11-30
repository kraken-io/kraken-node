// NodeJS libs
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

// External libs
const FormData = require('form-data')

// Internal libs
const KrakenApiData = require('./KrakenApiData')

// Constants and settings
const nameLen = 20
const readOptions = { flags: 'r' }

// Check that a value looks like a readable stream
function isStream(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        typeof value.pipe === 'function'
    )
}

// Open a file for reading. createReadStream is async, so the access
// check has to be sync to report a wrong path right away.
function openFile(filePath) {
    fs.accessSync(filePath, fs.constants.R_OK)
    return fs.createReadStream(filePath, readOptions)
}

/**
 * KrakenUploadData processing a data for uploading.
 * @class KrakenUploadData
 * @extends {FormData}
 */
class KrakenUploadData extends FormData {
    /**
     * @typedef {Object} FileOptions
     * @property {String|Object} header Header or headers
     * @property {Number} knownLength File known length
     * @property {String} filename File name
     * @property {String} filepath File path
     * @property {String} contentType Content type
     */

    /**
     * @typedef {Object} FileDetails
     * @property {String|Stream|Buffer} value Path to file or file data
     * @property {FileOptions} options File options {@link FileOptions}
     */

    /**
     * @typedef {Object} UploadOptions
     * @property {String|FileDetails} file Path to file or file details {@link FileDetails}
     */

    /**
     *
     * Constructs a new instance of KrakenUploadData and process options for uploading.
     *
     * @param {Kraken} kraken The kraken object instance
     * @param {UploadOptions} options The upload options {@link UploadOptions}     *
     */
    constructor(kraken, options) {
        super()
        const data = new KrakenApiData(kraken, options) // Process general kraken options
        delete data.file

        // Add options to the form as json
        this.append('data', data.toJson())

        // Prepare variables
        const file = options.file
        const isPath = typeof file === 'string' || file instanceof String
        let fileData
        let opt = {}

        // Processing various types of data.
        // Buffer and stream checks must not rely on `instanceof Object`:
        // a Buffer is an Object too, and `instanceof` fails across realms.
        if (isPath) {
            fileData = openFile(String(file))
            opt.filename = path.basename(String(file)) // Set the filename for form data
        } else if (Buffer.isBuffer(file) || isStream(file)) {
            fileData = file
        } else if (file && typeof file === 'object') {
            // TODO: In case of breaking changes - update
            // this block and method's options format to flat version
            if (typeof file.path === 'string') {
                fileData = openFile(file.path)
                opt.filename = path.basename(file.path)
            } else if (file.value) {
                fileData = file.value
            } else {
                throw new Error(
                    'Not found required option `file.path` or `file.value`'
                )
            }
            opt = Object.assign(opt, file.options) // Do not mutate user options
        } else {
            throw new Error('Not found required option `file`')
        }

        // Set length parameter for formData options in case if length
        // property is present. For a path, `length` is the length of the
        // path string, not the file size, so it must not be used.
        if (!isPath && typeof file.length === 'number') {
            opt.knownLength = file.length
        }

        // Generate random filename in case if it missing
        opt.filename =
            file.filename ||
            opt.filename ||
            crypto.randomBytes(nameLen).toString('hex')

        // Add file data and file options to form
        this.append('file', fileData, opt)
    }
}

module.exports = KrakenUploadData
