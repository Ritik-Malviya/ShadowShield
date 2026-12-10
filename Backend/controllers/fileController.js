const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ErrorResponse = require('../utils/errorResponse');
const asyncHandler = require('../middleware/async');
const File = require('../models/File');
const Activity = require('../models/Activity');
const SecurityEvent = require('../models/SecurityEvent');
const encryption = require('../utils/encryption');

const PREVIEWABLE_MIME_TYPES = [
  'image/jpeg', 'image/png', 'image/gif', 'image/svg+xml',
  'application/pdf',
  'text/plain', 'text/html', 'text/css', 'text/javascript',
  'audio/mpeg', 'audio/wav', 'audio/ogg',
  'video/mp4', 'video/webm', 'video/ogg'
];

const getUploadRootPath = () => {
  return path.resolve(
    process.env.FILE_UPLOAD_PATH || path.join(__dirname, '..', 'public', 'uploads')
  );
};

const getTempDir = () => {
  const tempDir = path.join(getUploadRootPath(), 'temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  return tempDir;
};

const safeUnlink = (targetPath) => {
  if (!targetPath) return;
  try {
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch (err) {
    console.error(`Error cleaning up file ${targetPath}: ${err.message}`);
  }
};

const sanitizeFilename = (filename) => {
  const base = path.basename(filename || 'download');
  return base.replace(/[\r\n"]/g, '_');
};

const keysMatch = (providedKey, expectedKey) => {
  if (!providedKey || !expectedKey) return false;
  const providedBuf = Buffer.from(String(providedKey).trim(), 'utf8');
  const expectedBuf = Buffer.from(String(expectedKey).trim(), 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
};

const hasFilePermission = (file, user) => {
  if (!file || !user) return false;
  if (file.owner && file.owner.toString() === user.id) return true;
  if (user.role === 'admin') return true;
  if (Array.isArray(file.authorizedEmails) && user.email) {
    return file.authorizedEmails.includes(user.email);
  }
  return false;
};

/**
 * Validates whether a file accessed by code is still available (not expired,
 * within maxAccess, and present on disk). Triggers self-destruction if expired
 * or exhausted and selfDestruct is enabled.
 */
async function enforceAccessCodeAvailability(file, req, next) {
  if (file.expiresAt && file.expiresAt < new Date()) {
    await SecurityEvent.create({
      type: 'info',
      message: `Attempt to access expired file: ${file.originalName}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 90
    });

    if (file.selfDestruct) {
      await handleFileDestruction(file, 'expiry');
    }

    next(new ErrorResponse('This access code has expired', 410));
    return false;
  }

  if (file.accessCount >= file.maxAccess) {
    await SecurityEvent.create({
      type: 'info',
      message: `Access limit reached for file: ${file.originalName}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 90
    });

    if (file.selfDestruct) {
      await handleFileDestruction(file, 'max_access');
    }

    next(new ErrorResponse('Maximum access count reached for this file', 410));
    return false;
  }

  if (!file.path || !fs.existsSync(file.path)) {
    next(new ErrorResponse('File not found on server', 404));
    return false;
  }

  return true;
}

/**
 * Shared handler for public access-code download, preview, and direct access.
 */
async function serveDecryptedFileByCode(req, res, next, { disposition, previewOnly }) {
  const { code } = req.params;
  const providedKey = (req.query.key || req.headers['x-encryption-key'] || '').toString().trim();

  const file = await File.findOne({ accessCode: code }).select('+encryptionKey');

  if (!file) {
    await SecurityEvent.create({
      type: 'warning',
      message: `Invalid access code attempt: ${code}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      aiConfidence: 85
    });
    return next(new ErrorResponse('Invalid access code', 404));
  }

  const isAvailable = await enforceAccessCodeAvailability(file, req, next);
  if (!isAvailable) return;

  if (previewOnly && !PREVIEWABLE_MIME_TYPES.includes(file.type)) {
    return next(new ErrorResponse('This file type cannot be previewed in browser', 400));
  }

  const requiresKey = file.classification === 'top-secret';
  if (requiresKey && !providedKey) {
    await SecurityEvent.create({
      type: 'warning',
      message: `Missing decryption key for top-secret file: ${file.originalName}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 90
    });
    return next(new ErrorResponse('This top-secret file requires an encryption key', 401));
  }

  if (providedKey && !keysMatch(providedKey, file.encryptionKey)) {
    await SecurityEvent.create({
      type: 'warning',
      message: `Invalid decryption key attempt for file: ${file.originalName}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 95
    });
    return next(new ErrorResponse('Invalid decryption key', 403));
  }

  const decryptionKey = providedKey || file.encryptionKey;
  if (!decryptionKey) {
    return next(new ErrorResponse('File encryption information not found', 500));
  }

  const tempDir = getTempDir();
  const safeName = sanitizeFilename(file.originalName);
  const tempDecryptedPath = path.join(
    tempDir,
    `${previewOnly ? 'preview' : 'download'}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${safeName}`
  );

  try {
    await encryption.decryptFile(file.path, tempDecryptedPath, decryptionKey);
  } catch (decryptErr) {
    safeUnlink(tempDecryptedPath);
    console.error('Decryption error:', decryptErr);
    return next(new ErrorResponse('Error decrypting file. It may be corrupted.', 500));
  }

  // Atomically check availability and increment accessCount so concurrent requests cannot bypass maxAccess
  const updatedFile = await File.findOneAndUpdate(
    {
      _id: file._id,
      expiresAt: { $gt: new Date() },
      $expr: { $lt: ['$accessCount', '$maxAccess'] }
    },
    {
      $inc: { accessCount: 1 },
      $set: { lastAccessed: new Date() },
      $push: {
        accessHistory: {
          ip: req.ip,
          location: req.headers['x-forwarded-for'] || 'Unknown',
          userAgent: req.headers['user-agent'],
          timestamp: new Date(),
          success: true,
          action: previewOnly ? 'view' : 'download'
        }
      }
    },
    { new: true }
  );

  if (!updatedFile) {
    safeUnlink(tempDecryptedPath);
    if (file.selfDestruct) {
      await handleFileDestruction(file, 'max_access');
    }
    return next(new ErrorResponse('This file has expired or reached its maximum access count', 410));
  }

  await Activity.create({
    type: 'access',
    title: previewOnly ? 'File Previewed' : 'File Downloaded',
    description: `File ${previewOnly ? 'previewed' : 'downloaded'} via access code: ${file.originalName}`,
    user: file.owner,
    resource: file._id,
    resourceModel: 'File',
    importance: file.classification === 'top-secret' ? 'high' : 'medium',
    metadata: {
      accessCount: updatedFile.accessCount,
      maxAccess: updatedFile.maxAccess
    }
  });

  res.setHeader('Content-Type', file.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);

  const fileStream = fs.createReadStream(tempDecryptedPath);
  let cleanedUp = false;

  const cleanupTempFile = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    safeUnlink(tempDecryptedPath);
  };

  fileStream.on('error', (streamErr) => {
    console.error('Error streaming decrypted file:', streamErr);
    cleanupTempFile();
    if (!res.headersSent) {
      next(new ErrorResponse('Error streaming decrypted file', 500));
    } else {
      res.destroy(streamErr);
    }
  });

  res.on('close', cleanupTempFile);

  res.on('finish', async () => {
    cleanupTempFile();
    if (updatedFile.selfDestruct && updatedFile.accessCount >= updatedFile.maxAccess) {
      try {
        await handleFileDestruction(updatedFile, 'max_access');
      } catch (destroyErr) {
        console.error('Error during post-access self-destruction:', destroyErr);
      }
    }
  });

  fileStream.pipe(res);
}

// @desc    Upload a file
// @route   POST /api/files
// @access  Private
exports.uploadFile = asyncHandler(async (req, res, next) => {
  if (!req.files || Object.keys(req.files).length === 0) {
    return next(new ErrorResponse('Please upload a file', 400));
  }

  const file = req.files.file;
  if (!file) {
    return next(new ErrorResponse('No file found with key "file"', 400));
  }

  if (!file.mimetype) {
    return next(new ErrorResponse('Please upload a valid file', 400));
  }

  const accessCode = crypto.randomBytes(12).toString('hex');
  const originalFileName = file.name;
  const fileExt = path.parse(file.name).ext;
  const secureFileName = `file_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${fileExt}`;
  file.name = secureFileName;

  const uploadPath = getUploadRootPath();
  if (!fs.existsSync(uploadPath)) {
    fs.mkdirSync(uploadPath, { recursive: true });
  }

  const userDir = path.join(uploadPath, req.user.id.toString());
  if (!fs.existsSync(userDir)) {
    fs.mkdirSync(userDir, { recursive: true });
  }

  const filePath = path.join(userDir, file.name);
  const tempFilePath = path.join(userDir, `temp_${file.name}`);

  file.mv(tempFilePath, async (err) => {
    if (err) {
      console.error('File move error:', err);
      return next(new ErrorResponse(`Problem with file upload: ${err.message}`, 500));
    }

    try {
      const encryptionKey = encryption.generateEncryptionKey();
      await encryption.encryptFile(tempFilePath, filePath, encryptionKey);
      safeUnlink(tempFilePath);

      const selfDestruct = req.body.selfDestruct === undefined
        ? true
        : req.body.selfDestruct === 'true' || req.body.selfDestruct === true;
      const parsedMaxAccess = parseInt(req.body.maxAccess, 10);
      const maxAccess = Number.isFinite(parsedMaxAccess) && parsedMaxAccess >= 1 ? Math.min(parsedMaxAccess, 100) : 1;
      const classification = req.body.classification || 'confidential';

      let expiresAt;
      if (req.body.expiresAt) {
        expiresAt = new Date(req.body.expiresAt);
        if (isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
          expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        }
      } else {
        expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      }

      let authorizedEmails = [];
      if (req.body.authorizedEmails) {
        authorizedEmails = req.body.authorizedEmails
          .split(',')
          .map((email) => email.trim())
          .filter((email) => email.length > 0);
      }

      const uploadedFile = await File.create({
        name: file.name,
        originalName: originalFileName,
        path: filePath,
        size: file.size,
        type: file.mimetype,
        encryptionKey,
        encryptionAlgorithm: 'aes-256-cbc',
        accessCode,
        expiresAt,
        maxAccess,
        selfDestruct,
        classification,
        authorizedEmails,
        owner: req.user.id,
        createdBy: req.user.id,
        accessHistory: [{
          ip: req.ip,
          location: req.headers['x-forwarded-for'] || 'Unknown',
          timestamp: Date.now(),
          success: true,
          action: 'upload'
        }]
      });

      await Activity.create({
        type: 'upload',
        title: 'File Uploaded',
        description: `User uploaded file: ${originalFileName}`,
        user: req.user.id,
        resource: uploadedFile._id,
        resourceModel: 'File',
        importance: classification === 'top-secret' ? 'high' : 'medium',
        metadata: {
          fileSize: uploadedFile.size,
          fileType: uploadedFile.type,
          selfDestruct,
          maxAccess,
          expiresAt
        }
      });

      await SecurityEvent.create({
        type: 'info',
        message: `File uploaded: ${originalFileName}`,
        user: req.user.id,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        resourceType: 'file',
        resourceId: uploadedFile._id,
        aiConfidence: 100
      });

      res.status(201).json({
        success: true,
        data: {
          _id: uploadedFile._id,
          name: uploadedFile.name,
          originalName: uploadedFile.originalName,
          size: uploadedFile.size,
          type: uploadedFile.type,
          accessCode: uploadedFile.accessCode,
          expiresAt: uploadedFile.expiresAt,
          classification: uploadedFile.classification,
          selfDestruct: uploadedFile.selfDestruct,
          maxAccess: uploadedFile.maxAccess,
          encryptionKey: uploadedFile.encryptionKey,
          encryptionAlgorithm: uploadedFile.encryptionAlgorithm
        }
      });
    } catch (error) {
      console.error('Error during file upload processing:', error);
      safeUnlink(tempFilePath);
      safeUnlink(filePath);
      next(error);
    }
  });
});

// @desc    Get all files for a user
// @route   GET /api/files
// @access  Private
exports.getFiles = asyncHandler(async (req, res, next) => {
  let filter;

  if (req.user.role === 'admin') {
    filter = req.query.user ? { owner: req.query.user } : {};
  } else {
    filter = { owner: req.user.id };
  }

  let query = File.find(filter);

  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 10;
  const startIndex = (page - 1) * limit;
  const endIndex = page * limit;
  const total = await File.countDocuments(filter);

  query = query.skip(startIndex).limit(limit);

  if (req.query.sort) {
    const sortBy = req.query.sort.split(',').join(' ');
    query = query.sort(sortBy);
  } else {
    query = query.sort('-createdAt');
  }

  await Activity.create({
    type: 'access',
    title: 'Files Accessed',
    description: 'User viewed their file list',
    user: req.user.id,
    importance: 'low'
  });

  const files = await query;

  const pagination = {};
  if (endIndex < total) {
    pagination.next = { page: page + 1, limit };
  }
  if (startIndex > 0) {
    pagination.prev = { page: page - 1, limit };
  }

  res.status(200).json({
    success: true,
    count: files.length,
    pagination,
    data: files
  });
});

// @desc    Download a single file as authenticated owner/admin/authorized user
// @route   GET /api/files/:id/download
// @access  Private
exports.getFile = asyncHandler(async (req, res, next) => {
  const file = await File.findById(req.params.id).select('+encryptionKey');

  if (!file) {
    return next(new ErrorResponse(`File not found with id of ${req.params.id}`, 404));
  }

  if (!hasFilePermission(file, req.user)) {
    await SecurityEvent.create({
      type: 'warning',
      message: `Unauthorized file access attempt: ${file.originalName}`,
      user: req.user.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 95
    });

    return next(new ErrorResponse('Not authorized to access this file', 401));
  }

  if (!file.encryptionKey) {
    return next(new ErrorResponse('File encryption information not found', 500));
  }

  if (!file.path || !fs.existsSync(file.path)) {
    return next(new ErrorResponse('File not found on server', 404));
  }

  const safeName = sanitizeFilename(file.originalName);
  const tempDecryptedFilePath = path.join(
    getTempDir(),
    `owner_download_${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${safeName}`
  );

  try {
    await encryption.decryptFile(file.path, tempDecryptedFilePath, file.encryptionKey);

    res.download(tempDecryptedFilePath, safeName, async (err) => {
      safeUnlink(tempDecryptedFilePath);

      if (err) {
        console.error('Download error:', err);
        if (!res.headersSent) {
          return next(new ErrorResponse('Error downloading file', 500));
        }
        return;
      }

      try {
        file.accessHistory.push({
          ip: req.ip,
          location: req.headers['x-forwarded-for'] || 'Unknown',
          timestamp: Date.now(),
          success: true,
          action: 'download',
          accessedBy: req.user.id
        });
        file.lastAccessed = Date.now();
        await file.save();
      } catch (saveErr) {
        console.error('Failed to update file access history:', saveErr);
      }
    });
  } catch (decryptErr) {
    console.error('Decryption error:', decryptErr);
    safeUnlink(tempDecryptedFilePath);
    return next(new ErrorResponse('Error decrypting file. It may be corrupted.', 500));
  }
});

// @desc    Get file metadata by ID
// @route   GET /api/files/:id
// @access  Private
exports.getFileById = asyncHandler(async (req, res, next) => {
  const file = await File.findById(req.params.id);

  if (!file) {
    return next(new ErrorResponse(`File not found with id ${req.params.id}`, 404));
  }

  if (!hasFilePermission(file, req.user)) {
    return next(new ErrorResponse('Not authorized to access this file', 403));
  }

  res.status(200).json({
    success: true,
    data: file
  });
});

// @desc    Get file info by access code (without consuming accessCount)
// @route   GET /api/files/access/:code/info
// @access  Public
exports.getFileInfoByCode = asyncHandler(async (req, res, next) => {
  const { code } = req.params;
  const file = await File.findOne({ accessCode: code });

  if (!file) {
    await SecurityEvent.create({
      type: 'warning',
      message: `Invalid access code attempt: ${code}`,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      aiConfidence: 85
    });

    return next(new ErrorResponse('Invalid access code', 404));
  }

  const isAvailable = await enforceAccessCodeAvailability(file, req, next);
  if (!isAvailable) return;

  file.accessHistory.push({
    ip: req.ip,
    location: req.headers['x-forwarded-for'] || 'Unknown',
    userAgent: req.headers['user-agent'],
    timestamp: Date.now(),
    success: true,
    action: 'info'
  });

  await file.save();

  const requiresKey = file.classification === 'top-secret';

  res.status(200).json({
    success: true,
    data: {
      originalName: file.originalName,
      size: file.size,
      type: file.type,
      expiresAt: file.expiresAt,
      selfDestruct: file.selfDestruct,
      classification: file.classification,
      maxAccess: file.maxAccess,
      accessCount: file.accessCount,
      requiresKey,
      requiresKeyMessage: requiresKey
        ? 'This top-secret file requires an encryption key to download'
        : null
    }
  });
});

// @desc    Access file with one-time code
// @route   GET /api/files/access/:code
// @access  Public
exports.accessFileWithCode = asyncHandler(async (req, res, next) => {
  await serveDecryptedFileByCode(req, res, next, {
    disposition: 'attachment',
    previewOnly: false
  });
});

// @desc    Download file using access code
// @route   GET /api/files/access/:code/download
// @access  Public
exports.downloadFileWithCode = asyncHandler(async (req, res, next) => {
  await serveDecryptedFileByCode(req, res, next, {
    disposition: 'attachment',
    previewOnly: false
  });
});

// @desc    Preview file using access code (if previewable)
// @route   GET /api/files/access/:code/preview
// @access  Public
exports.previewFileWithCode = asyncHandler(async (req, res, next) => {
  await serveDecryptedFileByCode(req, res, next, {
    disposition: 'inline',
    previewOnly: true
  });
});

// @desc    Delete file
// @route   DELETE /api/files/:id
// @access  Private
exports.deleteFile = asyncHandler(async (req, res, next) => {
  const file = await File.findById(req.params.id);

  if (!file) {
    return next(new ErrorResponse(`File not found with id of ${req.params.id}`, 404));
  }

  if (file.owner.toString() !== req.user.id && req.user.role !== 'admin') {
    await SecurityEvent.create({
      type: 'critical',
      message: `Unauthorized file deletion attempt: ${file.originalName}`,
      user: req.user.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 95
    });

    return next(new ErrorResponse('Not authorized to delete this file', 401));
  }

  await handleFileDestruction(file, 'manual', req.user.id);

  await SecurityEvent.create({
    type: 'info',
    message: `File deleted: ${file.originalName}`,
    user: req.user.id,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    resourceType: 'file',
    aiConfidence: 100
  });

  res.status(200).json({
    success: true,
    data: {}
  });
});

// @desc    Regenerate access code for a file
// @route   PUT /api/files/:id/regenerate-code
// @access  Private
exports.regenerateAccessCode = asyncHandler(async (req, res, next) => {
  const file = await File.findById(req.params.id);

  if (!file) {
    return next(new ErrorResponse(`File not found with id of ${req.params.id}`, 404));
  }

  if (file.owner.toString() !== req.user.id && req.user.role !== 'admin') {
    await SecurityEvent.create({
      type: 'warning',
      message: `Unauthorized attempt to regenerate access code: ${file.originalName}`,
      user: req.user.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 95
    });

    return next(new ErrorResponse('Not authorized to modify this file', 401));
  }

  file.accessCode = crypto.randomBytes(12).toString('hex');
  file.accessCount = 0;

  if (req.body.expiresAt) {
    file.expiresAt = new Date(req.body.expiresAt);
  }

  if (req.body.maxAccess) {
    file.maxAccess = parseInt(req.body.maxAccess, 10);
  }

  if (req.body.authorizedEmails !== undefined) {
    file.authorizedEmails = req.body.authorizedEmails
      ? req.body.authorizedEmails
          .split(',')
          .map((email) => email.trim())
          .filter((email) => email.length > 0)
      : [];
  }

  await file.save();

  await Activity.create({
    type: 'security',
    title: 'Access Code Regenerated',
    description: `User regenerated access code for file: ${file.originalName}`,
    user: req.user.id,
    resource: file._id,
    resourceModel: 'File',
    importance: 'medium'
  });

  await SecurityEvent.create({
    type: 'info',
    message: `Access code regenerated for file: ${file.originalName}`,
    user: req.user.id,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    resourceType: 'file',
    resourceId: file._id,
    aiConfidence: 100
  });

  res.status(200).json({
    success: true,
    data: {
      accessCode: file.accessCode,
      expiresAt: file.expiresAt,
      maxAccess: file.maxAccess
    }
  });
});

// @desc    Update file security settings
// @route   PUT /api/files/:id/security
// @access  Private
exports.updateFileSecurity = asyncHandler(async (req, res, next) => {
  const file = await File.findById(req.params.id);

  if (!file) {
    return next(new ErrorResponse(`File not found with id of ${req.params.id}`, 404));
  }

  if (file.owner.toString() !== req.user.id && req.user.role !== 'admin') {
    await SecurityEvent.create({
      type: 'warning',
      message: `Unauthorized attempt to update file security: ${file.originalName}`,
      user: req.user.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      resourceType: 'file',
      resourceId: file._id,
      aiConfidence: 95
    });

    return next(new ErrorResponse('Not authorized to modify this file', 401));
  }

  if (req.body.selfDestruct !== undefined) {
    file.selfDestruct = req.body.selfDestruct === 'true' || req.body.selfDestruct === true;
  }

  if (req.body.expiresAt) {
    const parsedExpiry = new Date(req.body.expiresAt);
    if (isNaN(parsedExpiry.getTime()) || parsedExpiry <= new Date()) {
      return next(new ErrorResponse('Expiration time must be a valid future date', 400));
    }
    file.expiresAt = parsedExpiry;
  }

  if (req.body.maxAccess !== undefined) {
    const parsedMaxAccess = parseInt(req.body.maxAccess, 10);
    if (!Number.isFinite(parsedMaxAccess) || parsedMaxAccess < 1 || parsedMaxAccess > 100) {
      return next(new ErrorResponse('Maximum access count must be between 1 and 100', 400));
    }
    file.maxAccess = parsedMaxAccess;
  }

  if (req.body.classification) {
    file.classification = req.body.classification;
  }

  if (req.body.authorizedEmails !== undefined) {
    file.authorizedEmails = req.body.authorizedEmails
      ? req.body.authorizedEmails
          .split(',')
          .map((email) => email.trim())
          .filter((email) => email.length > 0)
      : [];
  }

  await file.save();

  await Activity.create({
    type: 'security',
    title: 'File Security Updated',
    description: `User updated security settings for file: ${file.originalName}`,
    user: req.user.id,
    resource: file._id,
    resourceModel: 'File',
    importance: 'medium',
    metadata: {
      selfDestruct: file.selfDestruct,
      expiresAt: file.expiresAt,
      maxAccess: file.maxAccess,
      classification: file.classification
    }
  });

  await SecurityEvent.create({
    type: 'info',
    message: `Security settings updated for file: ${file.originalName}`,
    user: req.user.id,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    resourceType: 'file',
    resourceId: file._id,
    aiConfidence: 100
  });

  res.status(200).json({
    success: true,
    data: {
      selfDestruct: file.selfDestruct,
      expiresAt: file.expiresAt,
      maxAccess: file.maxAccess,
      classification: file.classification,
      authorizedEmails: file.authorizedEmails
    }
  });
});

// @desc    Verify a file's integrity using encryption key
// @route   POST /api/files/verify
// @access  Public
exports.verifyFile = asyncHandler(async (req, res, next) => {
  if (!req.files || !req.files.file) {
    return next(new ErrorResponse('Please upload a file to verify', 400));
  }

  if (!req.body.encryptionKey) {
    return next(new ErrorResponse('Encryption key is required', 400));
  }

  const file = req.files.file;
  const encryptionKey = req.body.encryptionKey;

  let originalFile;
  if (req.body.fileId) {
    originalFile = await File.findById(req.body.fileId).select('+encryptionKey');
    if (!originalFile) {
      return next(new ErrorResponse('Original file not found', 404));
    }
  }

  try {
    const tempDir = getTempDir();
    const safeName = sanitizeFilename(file.name);
    const tempFilePath = path.join(tempDir, `verify_${Date.now()}_${safeName}`);
    const tempDecryptedPath = path.join(tempDir, `decrypt_${Date.now()}_${safeName}`);

    await file.mv(tempFilePath);

    try {
      await encryption.decryptFile(tempFilePath, tempDecryptedPath, encryptionKey);

      const verificationResult = {
        success: true,
        message: 'File decrypted successfully',
        originalMatch: false
      };

      if (originalFile && originalFile.path && fs.existsSync(originalFile.path)) {
        const originalDecryptedPath = path.join(
          tempDir,
          `original_${Date.now()}_${sanitizeFilename(originalFile.originalName)}`
        );
        try {
          await encryption.decryptFile(
            originalFile.path,
            originalDecryptedPath,
            originalFile.encryptionKey
          );

          const fileHash1 = crypto.createHash('sha256').update(fs.readFileSync(tempDecryptedPath)).digest('hex');
          const fileHash2 = crypto.createHash('sha256').update(fs.readFileSync(originalDecryptedPath)).digest('hex');

          verificationResult.originalMatch = fileHash1 === fileHash2;
        } finally {
          safeUnlink(originalDecryptedPath);
        }
      }

      safeUnlink(tempFilePath);
      safeUnlink(tempDecryptedPath);

      return res.status(200).json({
        success: true,
        data: verificationResult
      });
    } catch (error) {
      console.error('Verification error:', error);
      safeUnlink(tempFilePath);
      safeUnlink(tempDecryptedPath);

      return res.status(400).json({
        success: false,
        error: 'File verification failed. The encryption key may be incorrect or the file is corrupted.'
      });
    }
  } catch (error) {
    console.error('Verification process error:', error);
    return next(new ErrorResponse('Error during file verification process', 500));
  }
});

// Helper function to handle file destruction
async function handleFileDestruction(file, reason, userId = null) {
  const deletedRecord = await File.findByIdAndDelete(file._id);

  safeUnlink(file.path);

  if (deletedRecord) {
    await Activity.create({
      type: 'destruction',
      title: 'File Destroyed',
      description: `File destroyed: ${file.originalName}`,
      user: userId || file.owner,
      resource: file._id,
      resourceModel: 'File',
      importance: 'high',
      metadata: {
        reason,
        originalName: file.originalName,
        classification: file.classification
      }
    });
  }

  return true;
}
