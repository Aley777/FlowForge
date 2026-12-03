# ⚡ FlowForge v1.1 — Visual Workflow Automation Platform

**Build, manage, and execute automated workflows without writing code.**

FlowForge is a visual workflow automation platform that allows users to design and execute automation pipelines through an intuitive drag-and-drop editor. Connect different services, define conditional logic, manage execution history, and automate repetitive tasks using a flexible node-based workflow engine.

\<p align="center">   \<a href="[https://flowforge-6ll1.onrender.com](https://flowforge-6ll1.onrender.com)">\<strong>🚀 Live Demo\</strong>\</a>   ·   \<a href="[https://github.com/Aley777/FlowForge](https://github.com/Aley777/FlowForge)">\<strong>GitHub Repository\</strong>\</a> \</p>

---

## ✨ Features

### Visual Workflow Editor

- Drag-and-drop, node-based workflow editor.
- Visual connections between workflow nodes.
- Canvas panning and zooming.
- Undo and redo support with up to 100 history steps.
- Keyboard shortcuts:
  - `Ctrl + Z` — Undo
  - `Ctrl + Shift + Z` — Redo
  - `Ctrl + S` — Save
- Automatic workflow versioning.
- Version history with change summaries and author information.
- Restore previous workflow versions.
- Import and export workflows using JSON.
- Duplicate existing workflows.
- Conflict detection to prevent accidental overwrites when multiple users edit the same workflow.

### Workflow Execution Engine

FlowForge includes a node-based execution engine supporting different automation operations:

| Node             | Description                                          |
| ---------------- | ---------------------------------------------------- |
| Manual Trigger   | Start workflows manually                             |
| Webhook Trigger  | Execute workflows through authenticated webhook URLs |
| Schedule Trigger | Run workflows using cron expressions and time zones  |
| HTTP Request     | Send HTTP requests to external APIs                  |
| Condition        | Implement conditional branching with Yes/No outputs  |
| Variable         | Assign and manage workflow variables                 |
| Delay            | Pause execution between steps                        |
| Email            | Send emails using SMTP                               |
| Database         | Store and retrieve workflow data                     |
| Notification     | Generate in-app notifications                        |
| Slack            | Send messages through Slack webhooks                 |
| Telegram         | Send messages through Telegram bots                  |
| Log              | Record execution information                         |

Additional execution capabilities:

- Conditional branching.
- Dynamic variable and output references.
- Configurable retry attempts per node.
- Continue-on-error execution behavior.
- Loop protection and execution limits.
- Detailed execution logs.
- Automatic notifications when workflow executions fail.

### Dynamic Data Mapping

FlowForge supports dynamic expressions that allow nodes to access data from triggers, previous nodes, and workflow variables.

Examples:

```text
{{trigger.body.email}}
{{nodes.step_name.output}}
{{vars.variable_name}}
{{last}}
```

This makes it possible to transfer data between workflow steps without manually writing integration code.

### Execution History

- Complete workflow execution history.
- Individual node execution details.
- Input and output data inspection.
- Error messages and execution durations.
- Execution status tracking.
- Information about who triggered each execution.
- Automatic notifications for failed executions.

### User Management & Role-Based Access Control

FlowForge includes a role-based permission system with three user roles:

| Role          | Permissions                                          |
| ------------- | ---------------------------------------------------- |
| Administrator | Full access, including user management               |
| Editor        | Create, edit, execute, delete, and restore workflows |
| Viewer        | Read-only access to workflows                        |

Security features:

- Password hashing using `scrypt`.
- Signed authentication tokens.
- Role-based API authorization.
- Login rate limiting.
- Secret masking in execution logs and workflow exports.
- Webhook token protection.
- Protection against deleting or demoting the last active administrator.
- Immediate enforcement of role changes and account deactivation.

---

## 🛠️ Tech Stack

| Technology     | Purpose                            |
| -------------- | ---------------------------------- |
| Node.js        | Backend runtime                    |
| Express.js     | REST API and server                |
| SQLite         | Persistent application database    |
| better-sqlite3 | Database access                    |
| node-cron      | Scheduled workflow execution       |
| Nodemailer     | SMTP email integration             |
| HTML5          | Frontend structure                 |
| CSS3           | Frontend styling                   |
| JavaScript     | Frontend logic and workflow editor |
| Docker         | Containerization and deployment    |
| Render         | Cloud hosting                      |

---

## 🏗️ Architecture

```text
FlowForge/
│
├── src/
│   ├── server.js       # Express API, authentication, routes
│   ├── auth.js          # Password hashing and authorization
│   ├── engine.js        # Workflow execution engine
│   ├── nodes.js         # Node definitions and execution logic
│   ├── scheduler.js     # Cron-based scheduling
│   └── db.js            # SQLite database and migrations
│
├── public/
│   └──                # Frontend application
│
├── scripts/
│   ├── smoke.js        # Application smoke tests
│   └── reset-admin.js  # Administrator password reset
│
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── package.json
└── README.md
```

### Execution Flow

```text
Trigger
   |
   v
Workflow Engine
   |
   v
Node Execution
   |
   +----> Condition
   |         |
   |         +----> Yes
   |         |
   |         +----> No
   |
   v
External Integrations
   |
   v
Execution Results
   |
   v
SQLite Database
```

---

## 🚀 Getting Started

### Prerequisites

- Node.js 18.17 or later
- npm
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/Aley777/FlowForge.git
cd FlowForge
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file using the example configuration:

```bash
cp .env.example .env
```

Configure the required variables:

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD=your-secure-password
SESSION_SECRET=your-random-secret

PORT=3000
TRUST_PROXY=1
TZ=Europe/Istanbul
DATA_DIR=./data

RUN_RETENTION_DAYS=30
MAX_VERSIONS=50

ALLOW_PRIVATE_HTTP=false
MAX_STEPS=200
MAX_DELAY_SECONDS=30
```

Generate a secure session secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Important:** Never commit your `.env` file or expose authentication credentials and integration tokens.

### 4. Start the Application

```bash
npm start
```

The application will be available at:

```text
http://localhost:3000
```

On the first launch, FlowForge creates the initial administrator account using `ADMIN_USERNAME` and `ADMIN_PASSWORD` and initializes a sample workflow.

Additional users can be created through the **Users** section.

The initial administrator credentials are only used when the users table is empty.

### 5. Run Tests

```bash
npm test
```

This executes the application's smoke test suite, covering workflow functionality, roles, versioning, nodes, and security-related behavior.

---

## 🐳 Docker Deployment

FlowForge includes Docker support for containerized deployment.

### Build and Run

```bash
docker compose up -d --build
```

The application will be available at:

```text
http://localhost:3000
```

### Persistent Storage

The Docker Compose configuration uses a named volume:

```yaml
volumes:
  - flowforge-data:/app/data
```

SQLite database files are stored in `/app/data`.

Persistent storage is essential to preserve workflows, users, execution history, and other application data across container restarts and deployments.

---

## ☁️ Production Deployment

FlowForge is deployed on **Render** using Docker.

**Live Application:**
[https://flowforge-6ll1.onrender.com](https://flowforge-6ll1.onrender.com)

### Deployment Configuration

| Setting        | Value          |
| -------------- | -------------- |
| Platform       | Render         |
| Runtime        | Docker         |
| Dockerfile     | `./Dockerfile` |
| Branch         | `main`         |
| Database       | SQLite         |
| Data Directory | `/app/data`    |
| Health Check   | `/health`      |
| Instance Count | 1              |

### Required Production Configuration

Configure the following environment variables in your hosting provider:

```env
NODE_ENV=production
PORT=10000
DATA_DIR=/app/data
TRUST_PROXY=1
TZ=Europe/Istanbul
ADMIN_USERNAME=admin
ADMIN_PASSWORD=your-secure-password
SESSION_SECRET=your-random-secret
ALLOW_PRIVATE_HTTP=false
```

Also configure a persistent disk mounted at:

```text
/app/data
```

**Important:** FlowForge uses an embedded SQLite database and an in-process scheduler. Run a single application instance with persistent storage. Horizontal scaling requires migrating to a shared database and introducing a distributed job queue.

### Health Check

The application exposes a health endpoint:

```http
GET /health
```

Expected response:

```json
{
  "ok": true
}
```

---

## 🔌 Integrations

### Slack

1. Create an Incoming Webhook in your Slack workspace.
2. Copy the webhook URL.
3. Configure `SLACK_WEBHOOK_URL` in your environment variables, or enter it directly into the Slack node.

### Telegram

1. Create a bot using [@BotFather](https://t.me/BotFather).
2. Obtain your bot token.
3. Configure `TELEGRAM_BOT_TOKEN`.
4. Send a message to your bot.
5. Retrieve your Chat ID using the Telegram Bot API:

```text
https://api.telegram.org/bot<TOKEN>/getUpdates
```

### Email (SMTP)

Configure the following environment variables:

```env
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
```

If SMTP is not configured, email operations are simulated rather than delivered.

**Security note:** Integration credentials should preferably be stored in environment variables. Sensitive values are masked in execution logs and excluded from workflow exports.

---

## 🔐 Security & Data Management

- Passwords are hashed using `scrypt`.
- Authentication tokens are signed.
- API endpoints enforce role-based permissions.
- Login attempts are rate-limited.
- Webhook endpoints require unique tokens.
- Sensitive integration credentials are masked.
- Workflow execution is protected by configurable step and delay limits.
- Private network requests can be restricted using `ALLOW_PRIVATE_HTTP=false`.

### Administrator Password Reset

To reset an administrator password locally:

```bash
npm run reset-admin -- admin NewSecurePassword123
```

With Docker Compose:

```bash
docker compose exec flowforge node scripts/reset-admin.js admin NewSecurePassword123
```

---

## ⚙️ Configuration Reference

| Variable             | Description                         | Default                       |
| -------------------- | ----------------------------------- | ----------------------------- |
| `ADMIN_USERNAME`     | Initial administrator username      | `admin`                       |
| `ADMIN_PASSWORD`     | Initial administrator password      | Randomly generated if omitted |
| `SESSION_SECRET`     | Token signing secret                | Must be configured            |
| `PORT`               | Server port                         | `3000`                        |
| `TRUST_PROXY`        | Reverse proxy trust setting         | Disabled                      |
| `TZ`                 | Application time zone               | System time zone              |
| `DATA_DIR`           | SQLite database directory           | `./data`                      |
| `RUN_RETENTION_DAYS` | Execution history retention         | `30`                          |
| `MAX_VERSIONS`       | Maximum versions per workflow       | `50`                          |
| `SLACK_WEBHOOK_URL`  | Slack integration webhook           | Not configured                |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token                  | Not configured                |
| `SMTP_HOST`          | SMTP server hostname                | Not configured                |
| `SMTP_PORT`          | SMTP server port                    | `587`                         |
| `ALLOW_PRIVATE_HTTP` | Allow private network HTTP requests | `false`                       |
| `MAX_STEPS`          | Maximum workflow execution steps    | `200`                         |
| `MAX_DELAY_SECONDS`  | Maximum configured delay            | `30`                          |

---

## 🚧 Current Limitations & Future Improvements

- SQLite is designed for single-instance deployments. Horizontal scaling requires PostgreSQL and a distributed execution queue.
- Sensitive fields are removed from workflow exports and must be configured again after importing.
- Workflow version history is limited by `MAX_VERSIONS`.
- Two-factor authentication (2FA) is not currently implemented.
- Single Sign-On (SSO) and advanced audit logging are potential future improvements.

---

## 📄 License

This project is licensed under the MIT License.

---

## 👩‍💻 Author

**Aleyna Aydoğdu**

- GitHub: [@Aley777](https://github.com/Aley777)
- Project Repository: [FlowForge](https://github.com/Aley777/FlowForge)
- Live Demo: [flowforge-6ll1.onrender.com](https://flowforge-6ll1.onrender.com)

---

\<p align="center">
&#x20; \<strong>FlowForge — Design workflows. Automate processes. Build without limits.\</strong>
\</p>
