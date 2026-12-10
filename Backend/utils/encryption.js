const crypto = require('crypto');
const fs = require('fs');

const IV_LENGTH = 16;
const KEY_LENGTH = 32;

const parseEncryptionKey = (key) => {
  if (!key || typeof key !== 'string') {
    throw new Error('Encryption key is required');
  }
  const keyBuffer = Buffer.from(key, 'hex');
  if (keyBuffer.length !== KEY_LENGTH) {
    throw new Error('Invalid encryption key length');
  }
  return keyBuffer;
};

// Generate a random encryption key
exports.generateEncryptionKey = () => {
  return crypto.randomBytes(KEY_LENGTH).toString('hex');
};

// Encrypt a file
exports.encryptFile = (inputPath, outputPath, key) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    let finished = false;
    let input;
    let output;
    let cipher;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (input && !input.destroyed) input.destroy();
      if (cipher && !cipher.destroyed) cipher.destroy();
      if (output && !output.destroyed) output.destroy();
      reject(err);
    };

    try {
      const iv = crypto.randomBytes(IV_LENGTH);
      const keyBuffer = parseEncryptionKey(key);
      cipher = crypto.createCipheriv('aes-256-cbc', keyBuffer, iv);

      input = fs.createReadStream(inputPath);
      output = fs.createWriteStream(outputPath);

      input.on('error', fail);
      cipher.on('error', fail);
      output.on('error', fail);

      output.on('finish', () => {
        finished = true;
        if (output.closed && !settled) {
          settled = true;
          resolve();
        }
      });

      output.on('close', () => {
        if (finished && !settled) {
          settled = true;
          resolve();
        }
      });

      // Write the IV at the beginning of the file
      output.write(iv);
      input.pipe(cipher).pipe(output);
    } catch (err) {
      fail(err);
    }
  });
};

// Decrypt a file
exports.decryptFile = (inputPath, outputPath, key) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    let finished = false;
    let input;
    let output;
    let decipher = null;
    const ivChunks = [];
    let ivBytesRead = 0;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (input && !input.destroyed) input.destroy();
      if (decipher && !decipher.destroyed) decipher.destroy();
      if (output && !output.destroyed) output.destroy();
      reject(err);
    };

    try {
      const keyBuffer = parseEncryptionKey(key);
      input = fs.createReadStream(inputPath);
      output = fs.createWriteStream(outputPath);

      input.on('error', fail);
      output.on('error', fail);

      output.on('finish', () => {
        finished = true;
        if (output.closed && !settled) {
          settled = true;
          resolve();
        }
      });

      output.on('close', () => {
        if (finished && !settled) {
          settled = true;
          resolve();
        }
      });

      input.on('data', (chunk) => {
        if (settled) return;

        if (!decipher) {
          ivChunks.push(chunk);
          ivBytesRead += chunk.length;

          if (ivBytesRead < IV_LENGTH) {
            return;
          }

          const combined = Buffer.concat(ivChunks);
          ivChunks.length = 0;
          const iv = combined.subarray(0, IV_LENGTH);
          const restOfChunk = combined.subarray(IV_LENGTH);

          try {
            decipher = crypto.createDecipheriv('aes-256-cbc', keyBuffer, iv);
            decipher.on('error', fail);
            decipher.pipe(output);

            if (restOfChunk.length > 0 && !decipher.write(restOfChunk)) {
              input.pause();
              decipher.once('drain', () => {
                if (!settled && !input.destroyed) input.resume();
              });
            }
          } catch (err) {
            fail(err);
          }
          return;
        }

        if (!decipher.write(chunk)) {
          input.pause();
          decipher.once('drain', () => {
            if (!settled && !input.destroyed) input.resume();
          });
        }
      });

      input.on('end', () => {
        if (settled) return;
        if (!decipher) {
          fail(new Error('Encrypted file is truncated or missing IV'));
          return;
        }
        try {
          decipher.end();
        } catch (err) {
          fail(err);
        }
      });
    } catch (err) {
      fail(err);
    }
  });
};
