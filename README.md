## Overview

This project uses the following tech stack:
- Vite
- Typescript
- React Router v7 (all imports from `react-router` instead of `react-router-dom`)
- React 19 (for frontend components)
- Tailwind v4 (for styling)
- Shadcn UI (for UI components library)
- Lucide Icons (for icons)
- Convex (for backend & database)
- Convex Auth (for authentication)
- Framer Motion (for animations)
- Three js (for 3d models)

All relevant files live in the 'src' directory.

Use bun for the package manager.

## Setup

This project is set up already and running on a cloud environment, as well as a convex development in the sandbox.

## Environment Variables

The project is set up with project specific CONVEX_DEPLOYMENT and VITE_CONVEX_URL environment variables on the client side.

The convex server has a separate set of environment variables that are accessible by the convex backend.

Currently, these variables include auth-specific keys: JWKS, JWT_PRIVATE_KEY, and SITE_URL.

### Auth email sender (branding is permanently fixed)

Auth mail is always sent as **`The Archive`**. That display name is a hard
constant in `src/convex/auth/emailOtp.ts` — it is never read from an environment
variable, a project slug or a gateway default, so no mail client can render a
random identifier instead. Only the transport and the envelope *address* are
configurable, and both belong to the **Convex** deployment environment (add them
via the project's Keys / API keys UI, not in Vercel):

Auth mail is delivered **only** through EmailJS (`api.emailjs.com`). There is no
gateway or secondary provider: if these values are absent, sign-in fails with a
clear log line instead of silently routing somewhere else.

| Key | Purpose |
| --- | --- |
| `EMAILJS_SERVICE_ID` | EmailJS service the template is attached to. |
| `EMAILJS_TEMPLATE_ID` | EmailJS template that renders the code email. It must use one of `code`, `otp`, `verification_code`, `passcode` or `token`, and address the recipient with `to_email` / `email`. |
| `EMAILJS_PUBLIC_KEY` | EmailJS public key (`user_id`). |
| `EMAILJS_PRIVATE_KEY` | EmailJS private key (`accessToken`). Required: EmailJS only accepts server-side sends with it. |
| `EMAILJS_REPLY_TO` | Optional Reply-To address. Omitted from the payload when unset. |

`EMAILJS_SERVICE_ID` and `EMAILJS_TEMPLATE_ID` fall back to the deployment's
pinned `service_qsiz67g` / `template_hw7pwdh` when unset; the public and private
keys are always required.

> EmailJS sends as the address connected to the selected service, so connect a
> sender address you control in the EmailJS dashboard. The display name stays
> `Hawkins Lab — The Archive` in the rendered message.

Confirm exactly what the deployed backend will send — this sends no mail and
returns no secrets:

```bash
bun convex run auth/emailOtp:emailTransportInfo
```


# Using Authentication (Important!)

You must follow these conventions when using authentication.

## Auth is already set up.

All convex authentication functions are already set up. The auth currently uses email OTP and anonymous users, but can support more.

The email OTP provider is `src/convex/auth/DevEmailOTP.ts` and every code is delivered through
`sendAuthCode` in `src/convex/auth/emailOtp.ts` (EmailJS only, no fallback transport).
It is not a log-only stub: an unconfigured deployment fails the sign-in loudly instead
of pretending a mail was sent.

Also, DO NOT MODIFY THESE AUTH FILES: `src/convex/auth.config.ts` and `src/convex/auth.ts`.

## Using Convex Auth on the backend

On the `src/convex/users.ts` file, you can use the `getCurrentUser` function to get the current user's data.

## Using Convex Auth on the frontend

The `/auth` page is already set up to use auth. Navigate to `/auth` for all log in / sign up sequences.

You MUST use this hook to get user data. Never do this yourself without the hook:
```typescript
import { useAuth } from "@/hooks/use-auth";

const { isLoading, isAuthenticated, user, signIn, signOut } = useAuth();
```

## Protected Routes

The starter `/dashboard` route is protected with `RequireAuth`. Extend that page
for the product's authenticated experience, and reuse `RequireAuth` when adding
another protected route — do NOT hand-roll a redirect to `/auth`, since landing
on a bare sign-in form with no explanation of what was blocked is confusing.

`RequireAuth` states the block on the page the visitor asked for and sends them
to `/auth?returnTo=<current route>` when they choose to sign in, so they come
back to it. Pass `title` and `description` to say what the page is:

```tsx
<Route
  path="/dashboard"
  element={
    <RequireAuth
      title="Sign in to view your dashboard"
      description="Your projects and settings live here."
    >
      <Dashboard />
    </RequireAuth>
  }
/>
```

Pass `redirectImmediately` for a route where bouncing straight to `/auth` really
is better.

## Auth Page

The auth page is defined in `src/pages/Auth.tsx`. Send sign-in and sign-up actions
to `/auth`.

## Authorization

You can perform authorization checks on the frontend and backend.

On the frontend, you can use the `useAuth` hook to get the current user's data and authentication state.

You should also be protecting queries, mutations, and actions at the base level, checking for authorization securely.

## Adding a redirect after auth

The `/auth` route in `src/main.tsx` redirects to `/dashboard` by default. If the
product's main authenticated route is different, update `redirectAfterAuth` to
that route. A validated same-origin `returnTo` query parameter takes priority so
users can resume the protected page they originally requested. Never leave an
authenticated product redirecting back to the public landing page.

## Complete authenticated products

When the requested product implies accounts, a workspace, a dashboard, or other
signed-in functionality, the task is not complete with only a landing page and
auth form. Build the main authenticated experience, protect its route, and verify
that signing in reaches it.

# Frontend Conventions

You will be using the Vite frontend with React 19, Tailwind v4, and Shadcn UI.

Generally, pages should be in the `src/pages` folder, and components should be in the `src/components` folder.

Shadcn primitives are located in the `src/components/ui` folder and should be used by default.

## Page routing

Your page component should go under the `src/pages` folder.

When adding a page, update the react router configuration in `src/main.tsx` to include the new route you just added.

## Shad CN conventions

Follow these conventions when using Shad CN components, which you should use by default.
- Remember to use "cursor-pointer" to make the element clickable
- For title text, use the "tracking-tight font-bold" class to make the text more readable
- Always make apps MOBILE RESPONSIVE. This is important
- AVOID NESTED CARDS. Try and not to nest cards, borders, components, etc. Nested cards add clutter and make the app look messy.
- AVOID SHADOWS. Avoid adding any shadows to components. stick with a thin border without the shadow.
- Avoid skeletons; instead, use the loader2 component to show a spinning loading state when loading data.


## Landing Pages

You must always create good-looking designer-level styles to your application. 
- Make it well animated and fit a certain "theme", ie neo brutalist, retro, neumorphism, glass morphism, etc

Use known images and emojis from online.

If the user is logged in already, show the get started button to say "Dashboard" or "Profile" instead to take them there.

## Responsiveness and formatting

Make sure pages are wrapped in a container to prevent the width stretching out on wide screens. Always make sure they are centered aligned and not off-center.

Always make sure that your designs are mobile responsive. Verify the formatting to ensure it has correct max and min widths as well as mobile responsiveness.

- Always create sidebars for protected dashboard pages and navigate between pages
- Always create navbars for landing pages
- On these bars, the created logo should be clickable and redirect to the index page

## Animating with Framer Motion

You must add animations to components using Framer Motion. It is already installed and configured in the project.

To use it, import the `motion` component from `framer-motion` and use it to wrap the component you want to animate.


### Other Items to animate
- Fade in and Fade Out
- Slide in and Slide Out animations
- Rendering animations
- Button clicks and UI elements

Animate for all components, including on landing page and app pages.

## Three JS Graphics

Your app comes with three js by default. You can use it to create 3D graphics for landing pages, games, etc.


## Colors

You can override colors in: `src/index.css`

This uses the oklch color format for tailwind v4.

Always use these color variable names.

Make sure all ui components are set up to be mobile responsive and compatible with both light and dark mode.

Set theme using `dark` or `light` variables at the parent className.

## Styling and Theming

When changing the theme, always change the underlying theme of the shad cn components app-wide under `src/components/ui` and the colors in the index.css file.

Avoid hardcoding in colors unless necessary for a use case, and properly implement themes through the underlying shad cn ui components.

When styling, ensure buttons and clickable items have pointer-click on them (don't by default).

Always follow a set theme style and ensure it is tuned to the user's liking.

## Cerebro Studio & Cerebro AI

`/dashboard/tools/cerebro` is the Archive's CapCut-class editor. It ships a
frame-accurate multi-track timeline (video · audio · text · overlay) with split,
trim, speed ramps, keyframes, reverse, freeze-frame, optical-flow style slow-mo,
transform/PiP/crop/rotation, split-screen, blend modes, chroma key with edge
feather and spill suppression, masks (circle, rectangle, vignette, star, heart,
linear, mirror, brush polygon), transitions, a 16-look filter rack, LUTs and
S-curve grading, text styling and templates, stickers, vector overlays, a
procedural SFX and music rack, voiceover recording, vocal isolation, mixer
effects, and WebM export up to 4K/60.

Cerebro AI is **OpenRouter-only**: save your own key under
*API Integrations → My Cerebro AI*, set `CEREBRO_OPENROUTER_KEY` (or
`OPENROUTER_API_KEY`) on the Convex deployment for the shared default, and the
copilot, caption translation, image generation, storyboard-to-video shots and
outpainting all bill that provider — no Google AI Studio key is read anywhere
in this path.

The **Template hub** publishes and applies community edit recipes (tracks,
timings, grades, matte and effects). Media is never uploaded: object URLs belong
to the author's device, so apply a template to your own footage.

## Toasts

You should always use toasts to display results to the user, such as confirmations, results, errors, etc.

Use the shad cn Sonner component as the toaster. For example:

```
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
export function SonnerDemo() {
  return (
    <Button
      variant="outline"
      onClick={() =>
        toast("Event has been created", {
          description: "Sunday, December 03, 2023 at 9:00 AM",
          action: {
            label: "Undo",
            onClick: () => console.log("Undo"),
          },
        })
      }
    >
      Show Toast
    </Button>
  )
}
```

Remember to import { toast } from "sonner". Usage: `toast("Event has been created.")`

## Dialogs

Always ensure your larger dialogs have a scroll in its content to ensure that its content fits the screen size. Make sure that the content is not cut off from the screen.

Ideally, instead of using a new page, use a Dialog instead. 

# Using the Convex backend

You will be implementing the convex backend. Follow your knowledge of convex and the documentation to implement the backend.

## The Convex Schema

You must correctly follow the convex schema implementation.

The schema is defined in `src/convex/schema.ts`.

Do not include the `_id` and `_creationTime` fields in your queries (it is included by default for each table).
Do not index `_creationTime` as it is indexed for you. Never have duplicate indexes.


## Convex Actions: Using CRUD operations

When running anything that involves external connections, you must use a convex action with "use node" at the top of the file.

You cannot have queries or mutations in the same file as a "use node" action file. Thus, you must use pre-built queries and mutations in other files.

You can also use the pre-installed internal crud functions for the database:

```ts
// in convex/users.ts
import { crud } from "convex-helpers/server/crud";
import schema from "./schema.ts";

export const { create, read, update, destroy } = crud(schema, "users");

// in some file, in an action:
const user = await ctx.runQuery(internal.users.read, { id: userId });

await ctx.runMutation(internal.users.update, {
  id: userId,
  patch: {
    status: "inactive",
  },
});
```


## Common Convex Mistakes To Avoid

When using convex, make sure:
- Document IDs are referenced as `_id` field, not `id`.
- Document ID types are referenced as `Id<"TableName">`, not `string`.
- Document object types are referenced as `Doc<"TableName">`.
- Keep schemaValidation to false in the schema file.
- You must correctly type your code so that it passes the type checker.
- You must handle null / undefined cases of your convex queries for both frontend and backend, or else it will throw an error that your data could be null or undefined.
- Always use the `@/folder` path, with `@/convex/folder/file.ts` syntax for importing convex files.
- This includes importing generated files like `@/convex/_generated/server`, `@/convex/_generated/api`
- Remember to import functions like useQuery, useMutation, useAction, etc. from `convex/react`
- NEVER have return type validators.

---

## Deploying to Vercel

The app is a static Vite SPA backed by Convex, so a deploy only needs the built
`dist/` plus one environment variable.

1. **Import the repo** in Vercel. `vercel.json` already sets the framework, the
   build command (`npm run build`), the output directory (`dist`), asset cache
   headers, and the catch-all rewrite that sends every deep link
   (`/dashboard/ghost`, `/dashboard/tools/cerebro`, `/ghost/@tag`, …) to
   `index.html`. Without that rewrite Vercel answers `404 NOT_FOUND` for direct
   URL navigation and refreshes.
2. **Add the environment variable** in *Settings → Environment Variables*:

   | Key | Value |
   | --- | --- |
   | `VITE_CONVEX_URL` | your Convex deployment URL, e.g. `https://<deployment>.convex.cloud` |

   It is baked in at build time, so redeploy after adding or changing it.
   `src/lib/convex-url.ts` falls back to the project's known-good deployment so
   a bare deploy still boots, and it surfaces the value it is using; add the
   variable to point at your own deployment.

   Convex Auth and Web Push keys (`VAPID_*`, `PUSH_*`) live in the *Convex*
   deployment environment, not in Vercel.

3. **Backend functions** deploy separately: `npx convex deploy` (or push via
   `npx convex dev`) from a checkout that has `CONVEX_DEPLOY_KEY`. The build
   runs `npx convex codegen` first and falls back to the committed
   `src/convex/_generated/` output if codegen is unavailable in the CI sandbox.

### Common deploy failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| `404: NOT_FOUND` / `DEPLOYMENT_NOT_FOUND` on a deep link | SPA rewrite missing or the project's output directory is wrong | keep `vercel.json` and `vercel.json`'s `dist` output |
| Blank page, console error about a Convex client URL | `VITE_CONVEX_URL` missing at build time | add the variable and redeploy |
| `Server Error Called by client` from a mutation | old backend bundle still deployed | run `npx convex deploy` after changing `src/convex/**` |
| Build fails on `npx convex codegen` | no Convex auth in CI | the build script falls back to the committed `_generated` types |
