---
title: Users and roles
summary: The admin screen listing everyone who has signed in, with their roles and status, and the Roles and Activity tabs.
screens: ["/setup/users"]
roles: [admin]
---

# Users and roles

"Everyone who has signed in with their Microsoft 365 account. A new user can't open anything until
they have a role; their roles' permissions add up."

## Where

Setup → Company and access → **Users and roles**. Admins only.

## The Users tab

- **Add someone new** at the top says how a person is added. Nobody is made an account here: each
  signs in with their own work Microsoft account. Either press **Add someone** and give them their
  roles now, or ask them to sign in and then press **Give a role** on their row.
- **Search** finds people by name, email or role, in both lists below.
- A yellow note at the top says how many people "have signed in and are waiting for a role".
  They're listed first.
- Each row: **Name** ("You" marks yourself), **Email**, **Roles**, **Status** and **Last seen**.
  - **Live**: has a role and can use RL One.
  - **Pending**: signed in, no role yet; sees "Waiting for access".
  - **Disabled**: turned off; can't sign in.
  - **Restricted**: outside their access hours right now.
- Buttons on each row:
  - **Give a role** / **Edit roles** (or click the row): [Give someone a role](give-someone-a-role.md)
  - **Preferences**: [User preferences](user-preferences.md) and [Access hours](access-hours.md)
  - **Disable** / **Enable**: [Disable or enable a user](disable-a-user.md) (not on your own row)

### Not signed in yet

Below the list: people given roles before their first sign-in, by email. They get the roles
the moment they sign in, and move up to the Users list.

- **Add someone**, at the top of the tab, puts a person here: their email and roles
  ([Give someone a role](give-someone-a-role.md)). This is also how someone outside the company is let in: an address that is not @rlpackaging.ca can
  sign in only once it is on this list, and can be given only the **Outside designer** role.
- **Edit roles** (or click the row): change the roles, or **Remove** the person.

## The Roles tab

One card per role with its description and every permission it grants, in plain words, and a
**Preview** button to see RL One as that role ([Preview as a role](preview-as-a-role.md)).

## The Activity tab

"Every role given or taken away, and every account disabled or enabled":
[Access activity log](access-activity-log.md).

## Good to know

- People join the Users list when they first sign in. To set someone up before that, use
  **Add someone** at the top of the Users tab.
- Nobody can lock everyone out: you can't take away your own Admin role or disable yourself, and
  the last active admin can't be removed.
- Changes apply on the person's next click; they don't need to sign out.
- Two admins can edit the same person's roles: each save adds and removes only the roles that
  admin ticked or unticked.
- **Add someone** refuses an email already on the "Not signed in yet" list: edit their roles there.
- A person whose address is not @rlpackaging.ca is offered only the Outside designer role, here
  and in **Edit roles**: "This is not an @rlpackaging.ca address, so it can only be given a role
  meant for someone outside the company." Staff addresses can be given any role.
- Some staff are admins by configuration on each copy of RL One: if they lose the role, they get
  it back the next time they sign in (the Activity tab shows "Configuration (ADMIN_EMAILS)").
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).

## Coming from the old system

Replaces Users (`UTLm001`) and Programs (`UTLm002`) security: no passwords to set, and fixed roles
in place of 12 security groups ticked per user and per program.

## Related

- [Roles and permissions](roles-and-permissions.md)
- [Day one: admin](day-one-admin.md)
