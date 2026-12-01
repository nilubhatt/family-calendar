# Deploy: step by step

About 20 minutes, all in the AWS website. Nothing to install on your computer, and no AWS access keys or GitHub tokens are created.

## 1. Pick a region

Sign in to the AWS console. In the top-right corner, choose **US East (Ohio) us-east-2**. Use the same region for every step below.

## 2. Put your Claude API key in Parameter Store

1. In the search bar at the top, type **Parameter Store** and open it (it's part of Systems Manager).
2. Click **Create parameter**.
3. Fill in:
   - **Name:** `/family-calendar/anthropic-api-key`
   - **Tier:** Standard
   - **Type:** SecureString
   - **KMS key source:** My current account, with the default `alias/aws/ssm`
   - **Value:** paste your Claude API key
4. Click **Create parameter**.

Only the calendar's own server can read it. It never appears in the code or the deploy.

## 3. Get the code

On GitHub, open the family-calendar repo, click the green **Code** button, then **Download ZIP**.

## 4. Deploy from CloudShell

1. Click the CloudShell icon (a small `>_` box) in the top bar of the AWS console. Wait for the prompt.
2. Click **Actions → Upload file** and choose the ZIP you downloaded.
3. Paste these lines, one at a time:

```
unzip family-calendar-main.zip
cd family-calendar-main
npm ci --omit=dev
sam deploy --guided --capabilities CAPABILITY_IAM
```

4. Answer the questions:

| Question | Answer |
|---|---|
| Stack Name | `family-calendar` |
| AWS Region | `us-east-2` |
| Parent1Email | your email |
| Parent1Name | `Nil` (press Enter) |
| Parent2Email | Marian's email |
| Parent2Name | `Marian` (press Enter) |
| CaregiverEmail | Sabrina's email |
| CaregiverName | `Sabrina` (press Enter) |
| TimeZone | press Enter (`America/Chicago`) |
| ClaudeKeyParameterName | press Enter |
| Confirm changes before deploy | `y` |
| Allow SAM CLI IAM role creation | `y` |
| Disable rollback | `n` |
| AppFunction Function Url has no authentication. Is this okay? | `y` (the app checks each person's sign-in itself) |
| Save arguments to configuration file | `y` |
| SAM configuration file / environment | press Enter twice |

5. When it shows the change list, type `y` to deploy. It takes 2 to 4 minutes.
6. At the end, copy the **AppUrl** from the Outputs. That's the calendar's address.

## 5. Sign in on each phone

Each of you gets an email titled **Your Family Calendar sign-in** with a temporary password (check spam; it comes from an AWS address). The password works for 7 days.

- **Android (Chrome):** open the AppUrl, sign in and pick your own password, then menu ⋮ → **Add to Home screen** (or **Install app**).
- **iPhone (Sabrina, Safari only):** open the AppUrl in Safari, tap **Share → Add to Home Screen**, then open the calendar from the Home Screen icon and sign in. Alerts only work when it's opened from the Home Screen.
- On each phone, open **Settings** in the app and tap **Turn on alerts**, then allow notifications.
- **Photos:** the preview's photos aren't carried over. Nil or Marian adds them once in **Settings → Photos** (a wide family photo for the top, then one per person); everyone sees them after that.

## Updating later

In CloudShell, remove the old ZIP first so the upload keeps its name:

```
rm -f ~/family-calendar-main.zip
```

Download the new ZIP, upload it in CloudShell, and run this. It keeps your saved deploy answers (samconfig.toml):

```
cd ~ && cp family-calendar-main/samconfig.toml ~/samconfig.keep
rm -rf family-calendar-main && unzip -q family-calendar-main.zip && cp ~/samconfig.keep family-calendar-main/samconfig.toml
cd family-calendar-main && npm ci --omit=dev && sam deploy
```

The changes should list only the app function as Modify. If anything shows Delete or Replace, answer n and check first.

Your events are kept.

### Adding Sabrina without an email

She can sign in with just a name. In the project folder, add her name to the saved answers and deploy:

```
sed -i 's/^parameter_overrides = "\(.*\)"$/parameter_overrides = "\1 CaregiverSignInName=\\"sabrina\\""/' samconfig.toml
sam deploy
```

Type `y` at the change list (it adds one user). No email is sent. Then set her password yourself (at least 8 characters with a number), typing it in place of NEW_PASSWORD:

```
aws cognito-idp admin-set-user-password --user-pool-id POOL_ID --username sabrina@home.invalid --permanent --password 'NEW_PASSWORD'
```

She signs in with **sabrina** and that password. If she forgets it, run the same command with a new one.

## If something goes wrong

- **The invite email never came:** in the AWS console open **Cognito → User pools → family-calendar → Users**, pick the person, and choose **Reset password** or resend the invite.
- **Claude says it can't reach its key:** check the parameter name in step 2 is exactly `/family-calendar/anthropic-api-key`, in us-east-2.
- **Removing everything:** run `sam delete` in CloudShell. The events table is kept on purpose; delete it in DynamoDB if you really want it gone.
