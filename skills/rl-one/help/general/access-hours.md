---
title: Access hours
summary: Restrict someone to set hours of the day (Vancouver time); outside them they see "Outside your access hours".
screens: ["/setup/users"]
roles: [admin]
---

# Access hours

Limit when someone may use RL One, for example a temporary worker only during their shift.

## Where

Setup → Company and access → **Users and roles** → **Preferences** on the person's row → **Restricted access hours**.
Admins only.

## Steps

1. Tick **Restricted access hours**: "They can use RL One only between these times (Vancouver
   time). An end before the start runs past midnight."
2. Enter **From** and **Until**, like 07:00 and 17:00.
3. Click **Save preferences**.

To lift the limit, untick it and save.

## Good to know

- Times are the plant's (Vancouver) time, whatever time zone the person is in.
- For a night shift, put the end before the start: 22:00 to 06:00.
- The start and end must differ.
- It's checked on every click: at the end of their hours the next thing they do shows "Outside
  your access hours", with the hours they may use it. Their status shows **Restricted** while
  they're outside them.
- You can't restrict your own hours.

## Coming from the old system

The old system's restricted access hours on the Users screen (`UTLm001`).

## Related

- [User preferences](user-preferences.md)
- [Waiting for access](waiting-for-access.md)
