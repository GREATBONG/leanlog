# Set up Google Drive sync (one time, about 10 minutes)

LeanLog syncs your phone and laptop through a hidden app folder in your **personal** Google Drive.
To do that, Google needs a "Client ID" that identifies your copy of the app. It's free, and you
only do this once.

The Client ID isn't a password. It only works from the web addresses you list in step 4.

## 1. Create a Google Cloud project
1. Open https://console.cloud.google.com/ and sign in with your **personal** Google account.
2. At the top, click the project picker, then **New project**. Name it `LeanLog` and click **Create**.
3. Make sure `LeanLog` is selected in the project picker.

## 2. Turn on the Google Drive API
1. Go to **APIs & Services → Library**.
2. Search for **Google Drive API**, open it, and click **Enable**.

## 3. Set up the consent screen
1. Go to **APIs & Services → OAuth consent screen** (it may be called **Google Auth Platform → Branding**).
2. Click **Get started**. App name: `LeanLog`. Support email: your email.
3. Audience: **External**. Contact email: your email. Agree and **Create**.
4. Go to **Audience** and, under **Test users**, click **Add users** and add your own Gmail address.
   (While the app is in "Testing", only the people listed here can sign in. That's what you want.)
5. Go to **Data access → Add or remove scopes**, tick `.../auth/drive.appdata`, and **Save**.

## 4. Create the Client ID
1. Go to **APIs & Services → Credentials** (or **Clients**) and click **Create credentials → OAuth client ID**.
2. Application type: **Web application**. Name: `LeanLog web`.
3. Under **Authorized JavaScript origins**, add each address you'll open LeanLog from:
   - `http://localhost:8770` (for testing on your laptop)
   - your hosted address, for example `https://YOURNAME.github.io` (no trailing slash, no path)
4. Leave "Authorized redirect URIs" empty. Click **Create**.
5. Copy the **Client ID**. It ends in `.apps.googleusercontent.com`.

## 5. Connect in the app
1. Open LeanLog, then **Settings → Google Drive sync**.
2. Paste the Client ID and tap **Connect Google Drive**.
3. Sign in, and allow access to "its own configuration data in your Google Drive".
   (Google may warn that the app isn't verified. That's expected for your own test app.
   Tap **Continue**.)
4. Do the same on your other device. Both now sync.

## How it behaves
- Syncs automatically after you log something, and when you open the app.
- Google's sign-in lasts about an hour. After that, the app shows **Tap to sync** on the Today screen.
  One tap re-signs you in. It usually doesn't ask for anything again.
- Data lives in Drive's hidden app folder. You won't see it in your Drive file list, but it counts
  toward your storage (roughly 100 MB a year with daily photos).
- To remove everything from Drive: Google Drive (web) → Settings → **Manage apps** → LeanLog → **Delete hidden app data**.
