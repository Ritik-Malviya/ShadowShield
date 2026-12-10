# ShadowShield

A full-stack secure file-sharing platform built with React, TypeScript, Express, and MongoDB. ShadowShield encrypts uploaded files at rest using AES-256-CBC, generates shareable access-code links with expiration and access-count self-destruction rules, and tracks user activity and security events.

---

## Key Features (Verified MVP)

- **Authentication & Sessions:** User registration, login, profile updates, and password management backed by `bcryptjs` password hashing, JWT bearer tokens, and HTTP-only cookies.
- **AES-256-CBC File Encryption at Rest:** Uploaded files are encrypted on disk with per-file 256-bit keys and random 16-byte IVs via Node.js `crypto` ([Backend/utils/encryption.js](Backend/utils/encryption.js)).
- **Configurable Access Controls & Self-Destruction:**
  - Time-based expiration (`expiresAt`) and maximum access limits (`maxAccess`).
  - Automatic file and database record destruction (`handleFileDestruction`) when a file expires or reaches `maxAccess` (with `selfDestruct` enabled), plus manual deletion from the dashboard.
  - Optional encryption-key enforcement for `top-secret` classified files during preview and download.
- **One-Time / Shareable Access Page:** Public `/access/:accessId` view supporting metadata inspection, in-browser preview for supported media/text/PDF MIME types, and decrypted file download.
- **Activity Feed & Security Event Logging:** Tracks uploads, file accesses, deletions, security rule changes, and invalid access attempts in MongoDB, surfaced in the dashboard and Security Log view.

> **MVP Scope Note:** Direct user-to-user messaging endpoints exist on the backend (`/api/messages`), while the messaging UI (`/messages`) is scoped out of this MVP release.

---

## Tech Stack

### Frontend (`Frontend/`)
- **React 18** + **TypeScript 5**
- **Vite 5** (`@vitejs/plugin-react-swc`)
- **React Router DOM v6**
- **Tailwind CSS** + **Radix UI** primitives + **Lucide React**
- **Axios**

### Backend (`Backend/`)
- **Node.js** + **Express 4**
- **MongoDB** + **Mongoose 7**
- **jsonwebtoken** + **bcryptjs**
- **express-fileupload** + **cors** + **cookie-parser** + **morgan** + **dotenv**

---

## Architecture

```text
Frontend (React + Vite, http://localhost:5173)
  │  Axios (VITE_API_URL=http://localhost:5000, Bearer JWT)
  ▼
Backend (Express REST API, http://localhost:5000)
  ├── /api/auth        ──► Auth & user profile
  ├── /api/files       ──► Encrypted upload, owner download, security rules, /access/:code/*
  ├── /api/activities  ──► User activity feed & summary
  ├── /api/security    ──► Security event logs & admin stats
  └── /api/messages    ──► Backend message CRUD API
  │
  ├──► Local/Configured Upload Storage (Backend/public/uploads/)
  └──► MongoDB (Users, Files, Activities, SecurityEvents, Messages)
```

---

## Getting Started

### Prerequisites
- **Node.js** (v18+ recommended; verified on Node v24.12.0) and **npm**
- **MongoDB** (MongoDB Atlas cluster or local MongoDB instance)

### 1. Install Dependencies

```bash
# Root helper scripts (optional)
npm install

# Backend dependencies
cd Backend
npm install

# Frontend dependencies
cd ../Frontend
npm install
```

### 2. Configure Environment Variables

Copy the example environment files and populate your own values:

```bash
cp Backend/.env.example Backend/.env
cp Frontend/.env.example Frontend/.env
```

**`Backend/.env`**

```env
NODE_ENV=development
PORT=5000
MONGO_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/shadowshield?retryWrites=true&w=majority
JWT_SECRET=replace_with_a_strong_random_secret
JWT_EXPIRE=30d
JWT_COOKIE_EXPIRE=30
FILE_UPLOAD_PATH=./public/uploads
FRONTEND_URL=http://localhost:5173
```

**`Frontend/.env`**

```env
# Must NOT include a trailing /api suffix
VITE_API_URL=http://localhost:5000
```

### 3. Verify Connectivity & Build

```bash
# Test MongoDB and upload directory permissions (run from Backend/)
cd Backend
node test-db.js
node test-fs.js

# Type-check and build Frontend (run from Frontend/)
cd ../Frontend
npx tsc --noEmit
npm run build
```

### 4. Run Locally (Development)

Start the Backend and Frontend in separate terminals:

```bash
# Terminal 1 — Backend (http://localhost:5000)
cd Backend
npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd Frontend
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Project Structure

```text
ShadowShield/
├── Backend/
│   ├── config/
│   │   └── db.js                      # MongoDB connection
│   ├── controllers/
│   │   ├── activityController.js
│   │   ├── authController.js
│   │   ├── fileController.js
│   │   ├── messageController.js
│   │   └── securityController.js
│   ├── middleware/
│   │   ├── async.js
│   │   ├── auth.js                    # JWT protection & role checks
│   │   ├── debugUpload.js
│   │   └── error.js                   # Centralized error handler
│   ├── models/
│   │   ├── Activity.js
│   │   ├── File.js
│   │   ├── Message.js
│   │   ├── SecurityEvent.js
│   │   └── User.js
│   ├── public/uploads/                # Encrypted file storage (gitignored)
│   ├── routes/
│   │   ├── activityRoutes.js
│   │   ├── authRoutes.js
│   │   ├── fileRoutes.js
│   │   ├── messageRoutes.js
│   │   └── securityRoutes.js
│   ├── utils/
│   │   ├── encryption.js              # AES-256-CBC stream encryption/decryption
│   │   └── errorResponse.js
│   ├── .env.example
│   ├── package.json
│   ├── server.js                      # Express app entry point
│   ├── test-db.js
│   ├── test-fs.js
│   └── vercel.json
├── Frontend/
│   ├── public/
│   │   └── vite.svg
│   ├── src/
│   │   ├── components/
│   │   │   ├── auth/                  # Login.tsx, Register.tsx
│   │   │   ├── dashboard/             # DashboardContent.tsx, ActivityFeed.tsx
│   │   │   ├── debug/                 # ConnectionStatusChecker.tsx
│   │   │   ├── files/                 # FileDashboard.tsx, FileUploadModal.tsx, FileAccessPage.tsx
│   │   │   ├── layout/                # Layout.tsx, Navbar.tsx
│   │   │   ├── security/              # AISecurityLog.tsx
│   │   │   ├── ui/                    # Radix / shadcn UI primitives
│   │   │   └── user/                  # UserProfile.tsx
│   │   ├── contexts/
│   │   │   └── AuthContext.tsx
│   │   ├── lib/
│   │   │   └── utils.ts
│   │   ├── services/
│   │   │   └── api.ts                 # Axios client & API helpers
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── .env.example
│   ├── components.json
│   ├── index.html
│   ├── package.json
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   ├── tsconfig.json
│   ├── tsconfig.node.json
│   ├── vercel.json
│   └── vite.config.ts
├── .gitignore
├── .renderignore
├── index.js                           # Root entry point forwarding to Backend/server.js
├── package.json
├── Procfile
├── render.yaml
├── SECURITY.md
└── start.sh
```

---

## REST API Reference

### Health
- `GET /` — API status summary
- `GET /health` — Health check and active CORS origin status

### Authentication (`/api/auth`)
- `POST /api/auth/register` — Register a new user (`name`, `email`, `password`)
- `POST /api/auth/login` — Authenticate and receive JWT token (`email`, `password`)
- `GET /api/auth/logout` *(Protected)* — Clear auth cookie
- `GET /api/auth/me` *(Protected)* — Get current user profile
- `PUT /api/auth/updatedetails` *(Protected)* — Update `name` / `email`
- `PUT /api/auth/updatepassword` *(Protected)* — Update password

### Files (`/api/files`)
- `POST /api/files` *(Protected, `multipart/form-data`)* — Upload and encrypt a file (`file`, optional `selfDestruct`, `maxAccess`, `classification`, `expiresAt`, `authorizedEmails`)
- `GET /api/files` *(Protected)* — List files owned by the current user (paginated)
- `GET /api/files/:id` *(Protected)* — Get file metadata by ID
- `GET /api/files/:id/download` *(Protected)* — Decrypt and download file as owner/authorized user
- `DELETE /api/files/:id` *(Protected)* — Delete file from disk and database
- `PUT /api/files/:id/security` *(Protected)* — Update `selfDestruct`, `expiresAt`, `maxAccess`, `classification`, `authorizedEmails`
- `PUT /api/files/:id/regenerate-code` *(Protected)* — Generate a new `accessCode` and reset `accessCount`
- `POST /api/files/verify` *(Public, `multipart/form-data`)* — Verify decryption/integrity with `file` and `encryptionKey`
- `GET /api/files/access/:code/info` *(Public)* — Get safe file metadata by access code (enforces expiry and `maxAccess`)
- `GET /api/files/access/:code` *(Public)* — Download decrypted file via access code (optional/required `key`)
- `GET /api/files/access/:code/download` *(Public)* — Download decrypted file via access code (increments `accessCount`, triggers `selfDestruct`)
- `GET /api/files/access/:code/preview` *(Public)* — Inline preview of decrypted file for supported MIME types (increments `accessCount`, triggers `selfDestruct`)

### Activities (`/api/activities`)
- `GET /api/activities` *(Protected)* — Paginated activity list
- `GET /api/activities/recent` *(Protected)* — Recent activities (`?limit=5`)
- `GET /api/activities/summary` *(Protected)* — Activity count aggregated by type

### Security (`/api/security`)
- `GET /api/security` *(Protected)* — List security events for current user (or all events for `admin`)
- `GET /api/security/stats` *(Protected, `admin`)* — Threat level & event counts
- `POST /api/security/generate-demo` *(Protected, `admin`)* — Seed demo security events

### Messages (`/api/messages` — Backend API)
- `GET /api/messages` *(Protected)* — List inbox/sent messages (`?type=inbox|sent`)
- `POST /api/messages` *(Protected)* — Create a message
- `GET /api/messages/:id` *(Protected)* — Read a message
- `DELETE /api/messages/:id` *(Protected)* — Delete a message

---

## Project Attribution & License

- **Maintainer / Developer (College Mini Project Build):** **Prashant Gourav**
- **Upstream Attribution & License:** Forked from [Ritik-Malviya/ShadowShield](https://github.com/Ritik-Malviya/ShadowShield), originally licensed under the **MIT License** (`Copyright (c) 2025 Ritik Malviya`).
