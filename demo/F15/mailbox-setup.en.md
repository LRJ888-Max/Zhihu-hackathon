# Inquiry Desk mailbox setup

Open [Inquiry Desk](https://inquiry.hzzw1998.online/) and choose a mailbox from **Inbox**. You can review incoming inquiries and save replies to the original mailbox’s Drafts folder. Gmail connected through Google can also send replies directly from Inquiry Desk after you confirm them.

## QQ Mail

1. Sign in to [QQ Mail](https://mail.qq.com/) in a desktop browser.
2. In Settings, look for **IMAP/SMTP** under the third-party service or account settings. Enable the service and follow the prompts to generate a client authorization code.
3. In Inquiry Desk, choose **Inbox → QQ Mail**. Enter the full `@qq.com` address and its authorization code. Select **Connect** and check that recent messages appear. [Tencent Cloud setup guide](https://cloud.tencent.com/document/product/1270/55456)

## Gmail

Choose **Inbox → Gmail → Connect with Google**. Select the mailbox on Google's consent page and grant access to read email, manage drafts, and send replies. Back in Inquiry Desk, check that recent messages appear. If setup is required, ask the workspace administrator to configure the Google OAuth client. After reviewing a message from Gmail, choose **Send with Gmail**, check the email preview, and select **Confirm send**.

Select **Use an app password instead** to connect via IMAP using the steps below.

1. Enable **2-Step Verification** on the Google account you want to connect.
2. Open [Google App Passwords](https://myaccount.google.com/apppasswords). Create a password for Inquiry Desk and copy the 16-character password.
3. Choose **Inbox → Gmail** in Inquiry Desk. Enter your full Gmail address and the generated app password, then select **Connect**. App passwords may be unavailable for some managed or protected accounts. [Google app password guide](https://support.google.com/mail/answer/185833?hl=en)

## Other and work mailboxes

1. Enable **IMAP** in your webmail or ask your email administrator to enable access for third-party clients. Generate the client authorization code or app password allowed by the provider.
2. Choose **Inbox → Other / IMAP**. Enter the full email address and the provider-issued credential. When the host is blank, use your provider’s **IMAP hostname**. Inquiry Desk connects via **IMAP over SSL/TLS on port 993**. Enter only the hostname.
3. Select **Connect** and verify that recent messages appear. For a custom domain, your administrator can confirm the hostname and permitted sign-in method.

| Provider | IMAP hostname | Credential |
| --- | --- | --- |
| NetEase 163 / 126 / Yeah | `imap.163.com` / `imap.126.com` / `imap.yeah.net` | Enable IMAP/SMTP in webmail and generate a client authorization code. |
| Yahoo Mail | `imap.mail.yahoo.com` | Generate an app password in Yahoo Account Security. [Yahoo IMAP settings](https://help.yahoo.com/kb/imap-settings-sln4075.html) |
| iCloud Mail | `imap.mail.me.com` | Enable two-factor authentication for your Apple Account and generate an app-specific password. [Apple IMAP settings](https://support.apple.com/en-mt/102525) · [App-specific passwords](https://support.apple.com/en-us/102654) |
| Tencent Exmail / Alibaba Mail | `imap.exmail.qq.com` / `imap.qiye.aliyun.com` | Confirm access is allowed for third-party clients and use the credential approved by your administrator. [Tencent Exmail settings](https://main.qcloudimg.com/raw/document/product/pdf/613_46019_cn.pdf#page=25) · [Alibaba Mail settings](https://help.aliyun.com/en/document_detail/36576.html) |

For Outlook.com, Hotmail and Microsoft 365 accounts that require OAuth sign-in, paste the inquiry text into Inquiry Desk or use your mail client to send the reply. This setup form accepts IMAP client credentials. [Microsoft authentication guidance](https://support.microsoft.com/en-us/support/known-issues/outlook-and-other-apps-are-unable-to-connect-to-outlook-com-when-using-basic-authentication)

## Test the Inbox and Drafts

1. Send a test inquiry to the mailbox from another account, then refresh Inbox and open the message.
2. Review the results and use **Save reply to Drafts** in Inbox.
3. Open the original mailbox to check the recipient, subject and body. If Inquiry Desk cannot identify a Drafts folder, copy the reply into your mail client. If the save result is uncertain, check the mailbox before trying again.

If authentication fails, check the account address, its app password or authorization code, and whether IMAP access is enabled. If the server is unreachable, ask the workspace administrator to check connectivity from the host to the IMAP server on TCP port 993. To switch or remove an account, use **Sign out** in Inbox.
