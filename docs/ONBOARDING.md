# Developer Onboarding Guide

Welcome to the Homework Supply project! This guide will take you from zero knowledge to being a functional contributor to our elearning platform.

## 📋 Table of Contents

1. [Project Overview](#project-overview)
2. [Prerequisites](#prerequisites)
3. [Development Environment Setup](#development-environment-setup)
4. [AWS Setup](#aws-setup)
5. [Local Development](#local-development)
6. [Testing](#testing)
7. [Development Workflow](#development-workflow)
8. [Architecture Overview](#architecture-overview)
9. [Key Concepts](#key-concepts)
10. [Getting Help](#getting-help)

## 🎯 Project Overview

Homework Supply is a web application for interactive Japanese language learning assignments. Built with:

- **Frontend**: Next.js, React, Material UI
- **Backend**: AWS Amplify Gen 2 (GraphQL API, Authentication, Storage)
- **Language**: Mixed JavaScript/TypeScript (transitioning to TypeScript)
- **Database**: AWS DynamoDB (via Amplify Data Client)
- **Storage**: AWS S3 (for audio, images, videos)
- **AI Integration**: OpenAI API for content generation and grading

### Key Features

- Interactive assignments with audio/image processing
- Real-time LLM feedback and grading
- User progress tracking
- Japanese vocabulary management
- Group/section management for instructors
- Mobile-responsive design

## ✅ Prerequisites

### Required Knowledge (We'll help you learn these)

- Basic JavaScript/React fundamentals
- HTML/CSS basics
- Git version control
- Command line basics

### Software Requirements

- **Node.js** (v20.9 or later, required by the installed Next.js version) - [Download here](https://nodejs.org/)
- **Git** - [Download here](https://git-scm.com/)

#### Optional Software

- **VS Code** (recommended) - [Download here](https://code.visualstudio.com/)
- **AWS CLI** - [Installation guide](https://aws.amazon.com/cli/) if you need to interact with AWS services

### Accounts Needed

- GitHub account (for code access)
- OpenAI API access (for AI features)

#### Optional Accounts

- AWS account (if you need to interact with AWS services)


## 🔧 Development Environment Setup

The development environment setup involves cloning the repository, installing dependencies, and configuring the necessary tools for local development.

### 1. Clone the Repository

```bash
git clone https://github.com/ExcitingTheory/amplify-homework-supply.git
cd amplify-homework-supply
```

### 2. Install Dependencies

```bash
npm install
```

## ☁️ AWS Setup

### 1. AWS SSO Login

You'll need to log into AWS SSO using a specific URL that will be provided to you:

```bash
# The URL will be filled in by a maintainer with access
# Example: https://your-organization.awsapps.com/start
# Open this URL in your browser and follow the SSO login process
```

**Note**: a maintainer with access will provide you with:

- The specific AWS SSO URL for our organization
- Your temporary credentials or login instructions
- The appropriate AWS profile configuration

### 2. Configure AWS CLI

After SSO login, configure your local AWS CLI:

```bash
aws configure sso
# Follow the prompts with information provided by a maintainer with access
```

### 3. Initialize Amplify

```bash
amplify configure
amplify init
# Choose existing environment when prompted
# Select 'dev' environment for development
```

### 4. Pull Backend Configuration

```bash
amplify pull
```

## 💻 Local Development

### 1. Start Development Server

```bash
npm run dev
```

The development server uses Next.js 15 with Turbopack and starts at
`https://localhost:3000`. Restart the server after changing the dev scripts.

#### Standalone HTTPS demos

`npm run serve:https:build` builds and serves the production bundle locally
over HTTPS. Stop this server before rebuilding `.next`, then restart it after
source changes. Standalone tracing must retain ONNX native binaries for the
build host's platform and architecture; otherwise server actions can fail
before their handlers run. Linux builds still exclude the macOS and Windows
runtime binaries.

The three-role Playwright runner in [`test/e2e/demos/`](../test/e2e/demos/)
records 1920x1080 videos under `test-results/demos/`. A failed instructor
recording recycles only the unit created by that run; successful recordings
retain their authored lesson. Cleanup failures are reported, not ignored.
The browser viewport also uses 1920x1080 CSS pixels at device scale 1, so the
recorded application fills the video instead of leaving unused borders.
Service workers remain enabled during setup and recording. The media cache
handles only GET requests to S3 or the configured CDN, never GraphQL or other
AWS service endpoints. Worker activation removes the legacy `s3-media-v2`
cache, which could contain responses cached without their request bodies.
The instructor walkthrough prompts autocomplete from the editor gutter, waits
for italic, translucent AI ghost text, accepts it with Tab, and verifies the
suggestion became editable lesson text without saving the prompt. Content completion
consumes the route's plain UTF-8 text stream, not the legacy AI SDK data protocol.
It also imports the cell-biology reading from `test/mocks/biology-cell-structure.md`
and uploads its matching `biology-cell-structure.pdf`. The PDF is attached through
the editor's HTML clipboard import with its S3 path and identity, rather than an
expiring signed URL. The recording waits for the PDF's first page to render.
Extraction completion alone is not import success: the walkthrough clicks both
import actions and requires a zero-error import summary for vocabulary and questions.
For readability, this walkthrough uses the editor's `leftWidth` URL setting for a
780-pixel width, verifies that width, and closes it while authoring. Application
defaults are unchanged.
The instructor flow also names the unit, demonstrates bold and italic text,
populates definition, meaning-association, and custom short-answer exercises, verifies the publish
mutation succeeds, and creates an assignment for the seeded
`Biology 101 - Period 3` section. Assignment creation is verified against the
backend response rather than only the success notification.
The capture chooses an already-open assignment window and verifies that the
assignment's availability starts before the recording time and ends afterward.
The instructor run writes `test-results/demos/instructor-lesson.json` only after
publishing and assigning successfully. The learner run requires that handoff and
opens its exact unit; it does not fall back to the old seeded AI exercise or the
`DEMO_AI_UNIT_ID` environment variable. A new instructor unit is checked for an
empty grade list before authoring.
Run the instructor capture first and invoke the learner capture only if it
succeeds; an unsuccessful instructor take must not consume a previous handoff.
The learner also records a spoken response and draws a separate response.
It completes matching, vocabulary, and custom short-answer practice before the
AI exercise, then finishes the quiz and verifies the assignment results screen.
The quiz is left until last because completing every block closes the workbook.
The admin tour moves directly between tools rather than returning to the hub
after each stop.
For unattended capture, Chromium's microphone input uses the committed
spoken-answer WAV at `test/mocks/biology-spoken-answer.wav`, which the seed also
uploads so it survives a sandbox teardown. Regenerate it only when the wording
should change, with `node scripts/demos/generate-spoken-answer.mjs --force`
(OpenAI TTS; needs OPENAI_API_KEY). The recording is transcribed before grading,
so it is graded on what it says. Grading responses are not mocked. Failed captures retain diagnostics and do not replace
the last successful video. The instructor capture logs failed network requests,
HTTP errors, CORS errors, and pending write requests on upload timeout; signed
URL queries and object paths are redacted.
Backend processors can emit partial mutation selection sets. Unit updates are
reloaded before replacing editor state, and blank file notifications are
hydrated before updating the Files list. The PDF details panel reloads extracted
content when document processing status changes.

The workbook retains the completed grade and answers until an explicit retry.
Concurrent block saves are serialized by `UnitProvider` and completion side
effects run only on the incomplete-to-complete transition. Identical
timestamps alone are not a safe basis for deleting historical attempts.

### 2. Key Development Commands

```bash
# Start development server
npm run dev

# Build for production
npm run build

# Run tests
npm run e2e

# Deploy backend changes
npm run build:amplify:dev

# Lint code
npm run lint
```

> **Large-schema sandbox deploys:** a from-scratch `npx ampx sandbox` can hit AppSync
> `429 Too Many Requests` throttling while creating resolvers/functions. The deploy logic
> in [amplify/backend.ts](../amplify/backend.ts) throttles this and exposes three knobs —
> `AMPLIFY_MODEL_WAVE_SIZE`, `AMPLIFY_RESOLVER_WAVE_SIZE`, and `AMPLIFY_INTRA_STACK_WAVE_SIZE`
> (all default `1`). See [AMPLIFY_DEPLOY_SEQUENCE.md](./AMPLIFY_DEPLOY_SEQUENCE.md) for the
> full procedure and safety rules.

### 3. Environment Variables

Create a `.env.local` file (will be gitignored):

```bash
# OpenAI API configuration
OPENAI_API_KEY=your_api_key_here

# Add any other local development variables
```

## 🧪 Testing

### Browser Testing

```bash
# Run Playwright browser tests
npm run e2e
```

Current test coverage is limited - expanding test coverage is a priority item.

## 🔄 Development Workflow

### 1. Branch Strategy

```bash
# Create feature branch
git checkout -b feature/your-feature-name

# Work on your changes
git add .
git commit -m "Clear, descriptive commit message"

# Push and create PR
git push origin feature/your-feature-name
```

### 2. Code Standards

- Use meaningful variable and function names
- Add comments for complex logic
- Follow existing code patterns
- Test your changes locally before pushing

### 3. Pull Request Process

1. Create descriptive PR title and description
2. Link any related issues
3. Request review from team members
4. Address review feedback
5. Merge after approval

## 🏗️ Architecture Overview

### Frontend Structure

```
pages/           # Next.js pages (routing)
├── index.js     # Home page
├── units.js     # Unit listing
├── grades.js    # Grade management
└── workbook/    # Assignment pages

src/
├── components/  # Reusable React components
├── context/     # React Context providers
├── graphql/     # GraphQL queries/mutations
├── models/      # Data models
└── utils/       # Utility functions
```

### Backend (AWS Amplify)

```
amplify/
├── api/         # GraphQL API schema
├── auth/        # Authentication configuration
├── function/    # Lambda functions
└── storage/     # S3 storage configuration
```

### Key Data Models

- **Unit**: Learning modules containing questions/content
- **Assignment**: Units assigned to students with due dates
- **Grade**: Student submissions and performance data
- **Section**: Groups of students (classes)
- **Word**: Japanese vocabulary entries

## 🔑 Key Concepts

### 1. AWS Amplify DataStore

We use Amplify DataStore for real-time data sync:

```javascript
import { DataStore } from "aws-amplify";
import { Unit } from "../models";

// Query data
const units = await DataStore.query(Unit);

// Create new record
await DataStore.save(new Unit({ name: "New Unit" }));
```

### 2. File Management

Audio, image, and video files are stored in S3:

```javascript
import { Storage } from "aws-amplify";

// Upload file
const result = await Storage.put("filename.jpg", file);

// Get file URL
const url = await Storage.get("filename.jpg");
```

### 3. Authentication

Client logout uses `signOutAndClearLocalAuthData()` from
[`src/utils/authSessionRecovery.ts`](../src/utils/authSessionRecovery.ts).
It also clears this Cognito client's remembered-device metadata, pending sign-in
state, and token-cookie chunks. It does not clear application preferences,
IndexedDB, or Cache Storage. If sign-in reports an unsupported password-verifier
challenge, use **Clear saved sign-in data** on the sign-in form; this performs the
same scoped cleanup and reloads the page to reset in-memory authentication state.

User auth with Cognito:

```javascript
import { Auth } from "aws-amplify";

// Get current user
const user = await Auth.currentAuthenticatedUser();

// Check user groups
const groups = user.signInUserSession.accessToken.payload["cognito:groups"];
```

### 4. AI Integration

OpenAI integration for content generation and grading:

- Content generation from text prompts
- Audio transcription and comparison
- Image analysis and feedback
- Automated grading based on expected answers

## 📚 Learning Resources

### Essential Reading

1. [Next.js Documentation](https://nextjs.org/docs) - Our frontend framework
2. [React Documentation](https://reactjs.org/docs) - UI library
3. [AWS Amplify Docs](https://docs.amplify.aws/) - Our backend platform
4. [Material UI](https://mui.com/) - Our component library

### Recommended Learning Path

1. **Week 1**: Familiarize with codebase, run local environment
2. **Week 2**: Understand data models and basic CRUD operations
3. **Week 3**: Work on small bug fixes and feature additions
4. **Week 4**: Take on more complex features

## 🆘 Getting Help

### When You're Stuck

1. **Check existing code** - Look for similar implementations
2. **Read documentation** - Check AWS Amplify and Next.js docs
3. **Search issues** - Look for similar problems in GitHub issues
4. **Ask questions** - Don't hesitate to reach out!

### Communication Channels

- **Slack/Teams**: Daily questions and quick help
- **GitHub Issues**: Bug reports and feature requests
- **Code Reviews**: Learning opportunities in PRs
- **Weekly Sync**: Regular check-ins with team

### Common Issues and Solutions

Check [GitHub Issues](https://github.com/ExcitingTheory/amplify-homework-supply/issues) or ask in Discord for common problems and solutions.

## 🎯 Next Steps

1. **Complete setup** following this guide
2. **Review the codebase** - Start with `app/[locale]/page.jsx` (home page)
3. **Read the docs** - [docs/README.md](./README.md) for architecture overview
4. **Review the Roadmap** - Understand the project's future plans
5. **Check GitHub Issues** - Look for existing discussions and solutions
6. **Look at the Storybook** - Review UI components and their usage
7. **Pick up first issue** - Look for "good first issue" labels
8. **Join team meetings** - Get familiar with current priorities
9. **Chat with us on Discord** - Join the team server for real-time communication

## 📄 Additional Documentation

- [Documentation Hub](./README.md) - Full docs index
- [API Documentation](./API.md) - Backend API details
- [Contributing Guidelines](../CONTRIBUTING.md) - Code standards
- [Storybook Onboarding](./STORYBOOK_ONBOARDING.md) - Component development
- [Features](./FEATURES.md) - Overview of project features
- [Roadmap](./ROADMAP.md) - Future plans and priorities
- [GitHub Issues](https://github.com/ExcitingTheory/amplify-homework-supply/issues) - Track bugs and feature requests
- [Discord Server](https://discord.com/invite/your-invite-link) - Real-time team communication
- [Storybook](https://storybook.js.org/) - UI component explorer
- Other stuff in the [docs](./) folder - Explore additional documentation as needed, tasks are marked as PLAN.md to indicate planned work.

Welcome to the team! ~coerce~ ~blackmail~ Invite your friends to join too!
