---
title: Disable or enable a user
summary: Turn off someone's RL One account straight away (signing them out everywhere), or turn it back on with the roles they had.
screens: ["/setup/users"]
roles: [admin]
---

# Disable or enable a user

Disable someone who has left, or whose access must stop now.

## Where

Setup → Company and access → **Users and roles** → Users tab. Admins only.

## Steps

1. Click **Disable** on their row.
2. Read "They're signed out everywhere straight away and can't sign in again until you enable
   them. Their roles are kept." and click **Disable**.

To let them back in, click **Enable** on their row, then **Enable**: "They can sign in again with
the roles they had."

## Good to know

- Their status shows **Disabled**. If they try to sign in they see "Your account is disabled".
- Their Claude connector stops working too. Enabling them doesn't bring it back: they connect
  Claude again.
- You can't disable yourself (there's no button on your own row), and the last active admin
  can't be disabled.
- Disabling them in Microsoft 365 also stops new sign-ins, but disabling here ends their open
  RL One sessions at once.
- Their records, History entries and files stay as they were.

## Related

- [Users and roles](users-and-roles.md)
- [Access activity log](access-activity-log.md)
