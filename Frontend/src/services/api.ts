import axios from 'axios';

const apiUrl = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');

// Create an axios instance using environment-configured API URL
const api = axios.create({
  baseURL: apiUrl,
  headers: {
    'Content-Type': 'application/json'
  },
  // Add timeout to avoid hanging requests
  timeout: 10000,
});

// Add a request interceptor to include the token in requests
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Add a response interceptor to log errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.config) {
      console.error(`API Error for ${error.config.method?.toUpperCase()} ${error.config.url}:`);
      console.error(`- Status: ${error.response?.status || 'No response'}`);
      console.error(`- Message: ${error.message}`);
      console.error(`- Full URL: ${error.config.baseURL}${error.config.url}`);
    } else {
      console.error('API Error:', error.message);
    }
    return Promise.reject(error);
  }
);

// Auth API endpoints
export const authAPI = {
  login: async (credentials: { email: string; password: string }) => {
    return api.post('/api/auth/login', credentials);
  },
  
  register: async (userData: { name: string; email: string; password: string }) => {
    return api.post('/api/auth/register', userData);
  },
  
  getProfile: async () => {
    // Change from '/auth/profile' to '/auth/me'
    return api.get('/api/auth/me');
  },
    logout: async () => {
    // Client-side logout (no server endpoint needed)
    return Promise.resolve({ data: { success: true } });
  },
    updateProfile: async (userData: { name?: string; email?: string }) => {
    return api.put('/api/auth/updatedetails', userData);
  }
};

// Extract readable API error message, including JSON payloads inside Blob responses
export const extractApiError = async (err: any, fallback: string): Promise<string> => {
  const responseData = err?.response?.data;
  if (responseData instanceof Blob) {
    try {
      const text = await responseData.text();
      const parsed = JSON.parse(text);
      if (parsed?.error || parsed?.message) {
        return parsed.error || parsed.message;
      }
    } catch {
      // Fall back if blob is not valid JSON
    }
  }
  return err?.response?.data?.error || err?.response?.data?.message || err?.message || fallback;
};

// File API endpoints
export const fileAPI = {
  getFileInfo: async (fileId: string) => {
    return api.get(`/api/files/${fileId}`);
  },

  downloadFile: async (fileId: string, options = {}) => {
    return api.get(`/api/files/${fileId}/download`, {
      ...options,
      responseType: 'blob',
    });
  },

  uploadFile: async (formData: FormData) => {
    return api.post('/api/files', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    });
  },

  updateFileSecurity: async (
    fileId: string,
    securityData: {
      selfDestruct?: boolean;
      expiresAt?: string;
      maxAccess?: number;
      classification?: string;
      authorizedEmails?: string;
    }
  ) => {
    return api.put(`/api/files/${fileId}/security`, securityData);
  },

  downloadFileWithCode: async (accessCode: string, options = {}) => {
    return api.get(`/api/files/access/${accessCode}/download`, {
      ...options,
      responseType: 'blob',
    });
  },

  verifyFile: async (formData: FormData) => {
    return api.post('/api/files/verify', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    });
  },

  getFiles: async () => {
    return api.get('/api/files');
  },

  deleteFile: async (fileId: string) => {
    return api.delete(`/api/files/${fileId}`);
  },

  getFileInfoByCode: async (accessCode: string) => {
    return api.get(`/api/files/access/${accessCode}/info`);
  },

  previewFileWithCode: async (accessCode: string, options = {}) => {
    return api.get(`/api/files/access/${accessCode}/preview`, {
      ...options,
      responseType: 'blob',
    });
  }
};

// Security API endpoints
export const securityAPI = {
  getSecurityEvents: async (page: number = 1) => {
    return api.get(`/api/security?page=${page}`);
  },
  generateDemoEvents: async () => {
    return api.post('/api/security/generate-demo');
  },
  getSecurityStats: async () => {
    return api.get('/api/security/stats');
  }
};

// Activity API endpoints
export const activityAPI = {
  getActivities: async (page: number = 1) => {
    return api.get(`/api/activities?page=${page}`);
  },
  
  getRecentActivities: async (limit: number = 5) => {
    return api.get(`/api/activities/recent?limit=${limit}`);
  },
  
  getActivitySummary: async () => {
    return api.get('/api/activities/summary');
  }
};

// Message API endpoints
export const messageAPI = {
  sendMessage: async (messageData: {
    recipients: string[];
    subject: string;
    content: string;
    classification?: string;
    selfDestruct?: boolean;
    priority?: string;
  }) => {
    return api.post('/api/messages', messageData);
  },
  
  getMessages: async (type: 'inbox' | 'sent' = 'inbox') => {
    return api.get(`/api/messages?type=${type}`);
  },
  
  getMessage: async (id: string) => {
    return api.get(`/api/messages/${id}`);
  },
  
  deleteMessage: async (id: string) => {
    return api.delete(`/api/messages/${id}`);
  }
};

// Export the API instance
export default api;