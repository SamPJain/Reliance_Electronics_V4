# Customer password reset
Set PUBLIC_SITE_URL=https://reliance-india.com in production (http://localhost:5001 locally).
<!-- Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD. SMTP must support TLS. -->
The new v4_password_resets table is created at startup; tokens are hashed, expire after 30 minutes, and are single-use. Reset sessions are not included in backups.
Test an activated customer, email delivery, invalid/expired/reused links, mismatched passwords, old password rejection, and existing session invalidation.
No new npm dependencies. Back up the database before deployment.
