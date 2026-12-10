import { Suspense } from "react";
import { Routes, Route, Navigate, useLocation, Outlet } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import Login from "./components/auth/Login";
import Register from "./components/auth/Register";
import DashboardContent from "./components/dashboard/DashboardContent";
import FileAccessPage from "./components/files/FileAccessPage";
import AISecurityLog from "./components/security/AISecurityLog";
import UserProfile from './components/user/UserProfile';
import Layout from "./components/layout/Layout";
import { Shield, User, Key, FileText } from 'lucide-react';
import FileDashboard from "./components/files/FileDashboard";
import EnhancedConnectionMonitor from "./components/debug/ConnectionStatusChecker";

const SettingsPage = () => {
  const { sessionId, user } = useAuth();

  return (
    <div className="container mx-auto p-4 max-w-4xl">
      <h1 className="text-2xl text-yellow-500 font-bold mb-6">Settings</h1>
      <div className="bg-gray-900 border border-gray-800 rounded-lg p-6">
        <div className="mb-4">
          <h2 className="text-lg text-white mb-2">Account Settings</h2>
          <p className="text-gray-400">Session and account overview for this MVP release</p>
        </div>

        <div className="mt-6 p-4 bg-gray-800 rounded-md">
          <h3 className="text-md text-yellow-400 mb-2">Session Information</h3>
          {sessionId ? (
            <div>
              <div className="text-sm text-white mb-2">
                Your current session is active and secure.
              </div>
              <div className="p-3 bg-gray-900 rounded border border-gray-700">
                <div className="text-xs text-yellow-500 mb-1 flex items-center">
                  <Key className="h-3 w-3 mr-1" />
                  Session Identifier
                </div>
                <div className="font-mono text-sm text-white break-all">
                  {sessionId}
                </div>
              </div>

              {user && (
                <div className="mt-4 p-3 bg-gray-900 rounded border border-gray-700">
                  <div className="text-xs text-yellow-500 mb-1 flex items-center">
                    <User className="h-3 w-3 mr-1" />
                    User Information
                  </div>
                  <div className="text-sm text-white">
                    <div><span className="text-gray-400">ID:</span> {user.id}</div>
                    <div><span className="text-gray-400">Name:</span> {user.name}</div>
                    <div><span className="text-gray-400">Email:</span> {user.email}</div>
                    <div><span className="text-gray-400">Role:</span> {user.role}</div>
                    <div><span className="text-gray-400">Clearance:</span> {user.clearanceLevel}</div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-amber-400">
              No active session detected. Try logging out and back in.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const MessagingUnavailablePage = () => (
  <div className="container mx-auto p-4 max-w-2xl">
    <div className="bg-gray-900 border border-gray-800 rounded-lg p-6 text-center space-y-3">
      <FileText className="h-10 w-10 text-yellow-500 mx-auto" />
      <h1 className="text-xl font-bold text-white">Secure Messaging Out of MVP Scope</h1>
      <p className="text-sm text-gray-400">
        Direct user-to-user messaging UI is not enabled in this MVP release. Please use Secure Files to upload encrypted files and share one-time access links.
      </p>
    </div>
  </div>
);

const NotFound = () => (
  <div className="min-h-screen flex flex-col items-center justify-center bg-gray-950 p-4">
    <Shield className="h-12 w-12 text-red-500 mb-4" />
    <h1 className="text-2xl text-yellow-500 font-bold mb-2">404 - Not Found</h1>
    <p className="text-gray-400 mb-6">The resource you requested does not exist</p>
    <button 
      className="px-4 py-2 bg-gray-800 text-white rounded hover:bg-gray-700"
      onClick={() => window.history.back()}
    >
      Go Back
    </button>
  </div>
);

// Update the ProtectedRoute component to use Layout
const ProtectedRoute = () => {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-950">
        <div className="flex flex-col items-center">
          <Shield className="h-12 w-12 text-yellow-500 mb-4 animate-pulse" />
          <p className="text-gray-400">Loading secure environment...</p>
        </div>
      </div>
    );
  }
  
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  
  return (
    <Layout>
      <Outlet />
    </Layout>
  );
};

function App() {
  return (
    <AuthProvider>
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-950">
          <Shield className="h-12 w-12 text-yellow-500 animate-pulse" />
        </div>
      }>
        <Routes>
          {/* Public routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/access/:accessId" element={<FileAccessPage />} />
          
          {/* Protected routes */}
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<DashboardContent />} />
            <Route path="/files" element={<FileDashboard />} />
            <Route path="/messages" element={<MessagingUnavailablePage />} />
            <Route path="/security-log" element={<AISecurityLog />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/profile" element={<UserProfile />} />
            {/* Redirect root to dashboard */}
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
          </Route>
          
          {/* Catch all */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <EnhancedConnectionMonitor />
    </AuthProvider>
  );
}

export default App;
