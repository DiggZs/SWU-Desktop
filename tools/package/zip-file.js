// Writes .zip files that keep each file's Unix permissions, so a Mac unpacks a program (Node, the app's start script)
// as something it can run. Used for the Mac package (build-mac-package.js) and the Mac parts of a release
// (tools\update\release.js); Windows' own tar.exe writes zips without them.
//
// Plain zip (no zip64): the app has some 20,000 files and well under 4 GB, and adding past either limit fails loudly.

const fs = require('fs');
const zlib = require('zlib');

const fileType = 0o100000;
const folderType = 0o040000;

/** The time and date of `date` the way a zip stores them (two-second steps, local time, from 1980). */
function dosTime(date) {
    const year = Math.max(1980, date.getFullYear());
    return {
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
        date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
}

class ZipFile {
    constructor(file) {
        this.handle = fs.openSync(file, 'w');
        this.offset = 0;
        this.entries = [];
        this.time = dosTime(new Date());
    }

    write(buffer) {
        fs.writeSync(this.handle, buffer);
        this.offset += buffer.length;
    }

    /**
     * Adds `name` (forward slashes; a folder ends with one) with `content` and Unix permissions `mode`. Content that
     * does not get smaller compressed (a zip, an image) is stored as it is.
     */
    add(name, content, mode) {
        const isFolder = name.endsWith('/');
        const nameBytes = Buffer.from(name, 'utf8');
        let method = 0;
        let stored = content;
        if (!isFolder && content.length > 0) {
            const compressed = zlib.deflateRawSync(content, { level: 6 });
            if (compressed.length < content.length) {
                method = 8;
                stored = compressed;
            }
        }
        if (this.entries.length >= 0xffff || this.offset + 30 + nameBytes.length + stored.length >= 0xffffffff) {
            throw new Error('too many files or too large for a zip without zip64');
        }
        const crc = isFolder ? 0 : zlib.crc32(content);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4); // version needed: 2.0
        header.writeUInt16LE(0x0800, 6); // names are UTF-8
        header.writeUInt16LE(method, 8);
        header.writeUInt16LE(this.time.time, 10);
        header.writeUInt16LE(this.time.date, 12);
        header.writeUInt32LE(crc, 14);
        header.writeUInt32LE(stored.length, 18);
        header.writeUInt32LE(content.length, 22);
        header.writeUInt16LE(nameBytes.length, 26);
        header.writeUInt16LE(0, 28);
        this.entries.push({ nameBytes, method, crc, compressedSize: stored.length, size: content.length, offset: this.offset,
            attributes: ((((isFolder ? folderType : fileType) | mode) << 16) | (isFolder ? 0x10 : 0)) >>> 0 });
        this.write(header);
        this.write(nameBytes);
        this.write(stored);
    }

    addFile(name, file, mode = 0o644) {
        this.add(name, fs.readFileSync(file), mode);
    }

    addFolder(name, mode = 0o755) {
        this.add(name.endsWith('/') ? name : `${name}/`, Buffer.alloc(0), mode);
    }

    /** Writes the zip's table of contents and closes the file. */
    close() {
        const start = this.offset;
        for (const entry of this.entries) {
            const record = Buffer.alloc(46);
            record.writeUInt32LE(0x02014b50, 0);
            record.writeUInt16LE((3 << 8) | 20, 4); // made on Unix (so the permissions are read), zip 2.0
            record.writeUInt16LE(20, 6);
            record.writeUInt16LE(0x0800, 8);
            record.writeUInt16LE(entry.method, 10);
            record.writeUInt16LE(this.time.time, 12);
            record.writeUInt16LE(this.time.date, 14);
            record.writeUInt32LE(entry.crc, 16);
            record.writeUInt32LE(entry.compressedSize, 20);
            record.writeUInt32LE(entry.size, 24);
            record.writeUInt16LE(entry.nameBytes.length, 28);
            record.writeUInt32LE(entry.attributes, 38);
            record.writeUInt32LE(entry.offset, 42);
            this.write(record);
            this.write(entry.nameBytes);
        }
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(this.entries.length, 8);
        end.writeUInt16LE(this.entries.length, 10);
        end.writeUInt32LE(this.offset - start, 12);
        end.writeUInt32LE(start, 16);
        this.write(end);
        fs.closeSync(this.handle);
    }
}

module.exports = { ZipFile };
