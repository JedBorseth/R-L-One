/**
 * The server `instructions` an MCP client gives the model when it connects: what RL One is
 * and how its data is written, so the model reads the tools' results right.
 */
export const MCP_INSTRUCTIONS = `RL One is the ERP of RL Packaging, a corrugated box manufacturer. These tools read RL One as the member of staff who connected it: they see exactly what that person may see on screen, with the same roles and permissions. Prices, costs and customer contact details come back blank (null) when that person may not see them; that is not missing data. A call they are not allowed to make fails with Forbidden and names the permission it needs. Most tools only read. Those that change records (their annotations say so) need the person's go-ahead every time: say exactly what will change, wait for them to agree, then call it, and report what changed. Where a preview tool exists (previewSupplierPriceChange), preview first and show the result. Never retry a change that failed without telling the person why it failed.

How RL One writes things:
- Customers and suppliers are identified by an account code (upper-case letters and digits, up to 10 characters), not by name. Find the code with listCustomers (search by name) before calling tools that take customerCode.
- Sizes are inches, stored as whole sixteenths of an inch: fields ending in 16ths hold sixteenths (12 3/8 in = 198). Convert to inches and fractions when talking to people, and back to sixteenths when calling tools. A box's size is inside length x width x depth. Board is described by width and length in inches.
- A spec (an item) is a product made for a customer, identified by its spec number (the item number on quotes and dockets). Specs have versions; getSpec returns the latest unless versionNo is given.
- A style is a box design (mostly FEFCO codes such as 0201), one row per style number and flute. A flute is the board's corrugation (B, C, E, BC, ...). A material is a board grade.
- Tooling is cutting dies and print plates; each lists the specs that use it.
- Lists are capped (50 rows unless you pass limit); narrow the search rather than paging through everything.`;
