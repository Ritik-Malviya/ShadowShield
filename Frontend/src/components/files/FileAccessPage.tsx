import React, { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { extractApiError, fileAPI } from '../../services/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { toast } from '../ui/use-toast';

const FileAccessPage = () => {
  const { accessId } = useParams<{ accessId: string }>();
  const [loading, setLoading] = useState(true);
  const [fileInfo, setFileInfo] = useState<any>(null);
  const [decryptionKey, setDecryptionKey] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isPreviewable, setIsPreviewable] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  const requiresKey = Boolean(fileInfo?.requiresKey);

  // Check if file type is previewable
  const checkIfPreviewable = (fileType: string) => {
    const previewableTypes = [
      'image/jpeg', 'image/png', 'image/gif', 'image/svg+xml',
      'application/pdf',
      'text/plain', 'text/html', 'text/css', 'text/javascript',
      'audio/mpeg', 'audio/wav', 'audio/ogg',
      'video/mp4', 'video/webm', 'video/ogg'
    ];
    return previewableTypes.includes(fileType);
  };

  // Fetch file info on component mount
  useEffect(() => {
    const fetchFileInfo = async () => {
      if (!accessId) {
        setLoadError('No access code provided.');
        setLoading(false);
        return;
      }

      try {
        const response = await fileAPI.getFileInfoByCode(accessId);
        const info = response.data.data;
        setFileInfo(info);

        const fileType = info.type || info.mimeType;
        setIsPreviewable(checkIfPreviewable(fileType));
      } catch (err: any) {
        const message = await extractApiError(err, 'Failed to fetch file info.');
        setLoadError(message);
      } finally {
        setLoading(false);
      }
    };

    fetchFileInfo();
  }, [accessId]);

  // Handle file download
  const handleDownload = async () => {
    if (!accessId) {
      setActionError('Access code is required.');
      return;
    }

    const trimmedKey = decryptionKey.trim();
    if (requiresKey && !trimmedKey) {
      setActionError('This top-secret file requires an encryption key.');
      return;
    }

    setDownloading(true);
    setActionError(null);

    try {
      const options = trimmedKey ? { params: { key: trimmedKey } } : {};
      const response = await fileAPI.downloadFileWithCode(accessId, options);

      const blob = new Blob([response.data], { type: fileInfo?.type || 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', fileInfo?.originalName || 'download');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast({
        title: 'Download Complete',
        description: 'Your file has been downloaded successfully.',
        duration: 3000,
      });
    } catch (err: any) {
      const message = await extractApiError(err, 'Failed to download file.');
      setActionError(message);
    } finally {
      setDownloading(false);
    }
  };

  // Handle file preview
  const handlePreview = async () => {
    if (!accessId) {
      setActionError('Access code is required.');
      return;
    }

    const trimmedKey = decryptionKey.trim();
    if (requiresKey && !trimmedKey) {
      setActionError('This top-secret file requires an encryption key.');
      return;
    }

    if (!isPreviewable) {
      setActionError('This file type cannot be previewed in browser.');
      return;
    }

    setPreviewing(true);
    setActionError(null);

    try {
      const options = trimmedKey ? { params: { key: trimmedKey } } : {};
      const response = await fileAPI.previewFileWithCode(accessId, options);

      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      const blob = new Blob([response.data], { type: fileInfo?.type || 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      setPreviewUrl(url);

      toast({
        title: 'Preview Ready',
        description: 'Your file is now ready for preview.',
        duration: 3000,
      });
    } catch (err: any) {
      const message = await extractApiError(err, 'Failed to preview file.');
      setActionError(message);
    } finally {
      setPreviewing(false);
    }
  };

  // Clean up preview URL when component unmounts
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-950 text-white">
        <p>Loading file information...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-950 text-white p-4">
        <p className="text-red-500 text-center">{loadError}</p>
      </div>
    );
  }

  // Render preview content based on file type
  const renderPreview = () => {
    if (!previewUrl) return null;

    const fileType = fileInfo?.type || fileInfo?.mimeType || '';

    if (fileType.startsWith('image/')) {
      return <img src={previewUrl} alt={fileInfo?.originalName} className="max-w-full max-h-[80vh] object-contain" />;
    } else if (fileType.startsWith('video/')) {
      return <video src={previewUrl} controls className="max-w-full max-h-[80vh]" />;
    } else if (fileType.startsWith('audio/')) {
      return <audio src={previewUrl} controls className="w-full" />;
    } else if (fileType === 'application/pdf') {
      return <embed src={previewUrl} type="application/pdf" width="100%" height="600px" />;
    } else if (fileType.startsWith('text/')) {
      return <iframe src={previewUrl} width="100%" height="600px" />;
    } else {
      return <p>Preview not available for this file type.</p>;
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-950 text-white p-4">
      <h1 className="text-2xl font-bold mb-4">Secure File Access</h1>
      <div className="bg-gray-800 p-6 rounded-lg shadow-md w-full max-w-md mb-6">
        <p className="text-lg font-semibold mb-2">{fileInfo?.originalName}</p>
        <p className="text-sm text-gray-400 mb-4">
          {fileInfo?.size > 1024 * 1024
            ? `${(fileInfo.size / (1024 * 1024)).toFixed(2)} MB`
            : `${(fileInfo.size / 1024).toFixed(2)} KB`}
        </p>

        {requiresKey && (
          <p className="text-xs text-amber-400 mb-3">
            {fileInfo?.requiresKeyMessage || 'This top-secret file requires an encryption key.'}
          </p>
        )}

        {actionError && (
          <div className="bg-red-900/30 border border-red-800 rounded p-2.5 text-red-400 text-xs mb-3">
            {actionError}
          </div>
        )}

        <Input
          type="text"
          placeholder={requiresKey ? 'Enter decryption key (required)' : 'Enter decryption key (optional)'}
          value={decryptionKey}
          onChange={(e) => {
            setDecryptionKey(e.target.value);
            if (actionError) setActionError(null);
          }}
          className="mb-4"
        />
        <div className="flex space-x-2">
          <Button
            onClick={handleDownload}
            disabled={downloading || (requiresKey && !decryptionKey.trim())}
            className="flex-1"
          >
            {downloading ? 'Downloading...' : 'Download File'}
          </Button>
          
          {isPreviewable && (
            <Button
              onClick={handlePreview}
              disabled={previewing || (requiresKey && !decryptionKey.trim())}
              className="flex-1"
              variant="outline"
            >
              {previewing ? 'Loading...' : 'Preview File'}
            </Button>
          )}
        </div>
      </div>

      {/* Preview area */}
      {previewUrl && (
        <div 
          ref={previewContainerRef}
          className="w-full max-w-4xl bg-gray-800 p-4 rounded-lg shadow-md"
        >
          <h2 className="text-xl font-semibold mb-4">File Preview</h2>
          <div className="overflow-auto">
            {renderPreview()}
          </div>
        </div>
      )}
    </div>
  );
};

export default FileAccessPage;