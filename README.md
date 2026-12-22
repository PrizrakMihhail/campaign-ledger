# Path to Glory Campaign Ledger

A browser-based campaign companion for Warhammer Age of Sigmar: Path to Glory. Keep the campaign, warbands, battles, quests, and unit progression together in one place.

## Open the app

**[Launch the Path to Glory Campaign Ledger](https://prizrakmihhail.github.io/campaign-ledger/)**

Personal ledgers work in your browser without an account or installation. Sign in with Google to use shared campaigns.

## What you can do

### Manage a campaign

- Set the campaign name, battlepack, region, points limit, and campaign resource. Enable the optional battlepack presets for guided aftermath and progression.
- See an overview of the active warband, recent battles, Glory Points, and active quests.
- Keep a dated campaign chronicle with campaign-wide or warband-specific notes.
- Manage several warbands in the same campaign, archive those no longer in play, or permanently remove a warband when it is no longer needed.
- Create, switch between, import, and delete separate campaigns from the Campaigns page.

### Manage a shared campaign

- Sign in with Google and open **Campaign Management**. Start a campaign, join one by code, or open a campaign you already belong to.
- Set the starting player count and world type when you create the campaign. The count includes the creator and determines the number of starting Kingdoms. The world type determines the atlas palette and terrain.
- Campaign Masters can enable the atlas and battlepack presets in campaign creation or **Campaign Settings**. The atlas and presets start disabled in new campaigns. Existing campaigns keep their atlas and territory. Pausing an atlas preserves its map and ownership.
- **Province buildings** is a separate add-on that requires the atlas. Players build from **Treasury** using their selected warband's Glory Points. Each player can build once per active stage. Buildings stay with the province, and each building type contributes at most once to an aftermath.
- A Fortress costs 50 Glory Points, requires a capital province, and adds 10 Glory Points after a battle. An Infirmary costs 30 Glory Points and heals up to the entered D3 roll of Battle Scars from one unit during aftermath. A Trade Route costs 25 Glory Points and adds one configured campaign resource after a battle.
- With the atlas enabled, players gain all four provinces of a free Kingdom on joining. A Kingdom is free while all four provinces are unclaimed. A Campaign Master or Moderator can assign a province or enable first conquest when no complete Kingdom is available.
- After joining, open your personal ledger’s **Settings** to import one warband from another campaign. Its roster and unit progression carry over. The new campaign starts with its own battles, quests, and resource balances.
- Campaign Masters can update settings and appoint a Moderator to help manage players and provinces. The owner can appoint a second Campaign Master or transfer ownership to another member.
- Use **Stage Planner** to name the current or next stage and arrange battle pairings. Masters and Moderators can start and end stages manually or set dates and times. Scheduled stages start once the current stage has ended.
- Generate a round robin or set a number of battles per player. Each round has at most one battle per player, with no repeat opponents. An odd roster gets one bye per round in a round robin. Fixed battle counts require an even roster.
- Empty player slots can be included in pairings. Each new player takes the lowest numbered open slot and inherits its pairings.
- **Campaign Settings** can change the atlas’s world style and add a name to its header while preserving the map’s provinces and ownership.
- Claimed provinces show the faction emblem of the owner’s active warband. The warband’s banner color identifies its territory.
- Open the same current-stage pairing in **Battle View** on each player's device. Both players enter the two scores as they play. The scorecards show which rounds agree and where the numbers differ.
- Have one player record the result in the shared **Battles Ledger**. The other player can apply their own campaign rewards through **Review aftermath**.
- **Your next actions** shows upcoming pairings and battle reports awaiting your aftermath. The **Organizer queue** shows open reports, outstanding aftermath, and province outcomes ready to review.
- Assign a province to a pairing in **Stage Planner**. After a report is filed, a Campaign Master or Moderator can retain the current owner or award the province to the approved winner. The atlas keeps each province's battle history.
- **Standings** use shared battle reports and show record, victory points, current-stage reporting progress, and provinces held when the atlas is enabled. **Archive** shows completed stages. Campaign Masters and Moderators can download the shared campaign as JSON.

### Build and develop warbands

- Choose a faction and import its available Battle Formation when creating a warband.
- The warband banner shows its faction emblem automatically. Custom factions use the shield banner.
- Add units from the built-in Age of Sigmar profile catalogue or enter a custom profile.
- Use **Import army** to add a Warhammer Age of Sigmar app text export or a New Recruit AoS 4 text, JSON, ROS or ROSZ export as a new warband. Review catalogue matches, unmatched units, and points before saving.
- Track points, model count, Reinforced status, Renown, rank, progression path, enhancements, Battle Scars, and injuries.
- Unit cards show advancement, recorded upgrades, the latest Renown or scar award, and progress toward a personal Renown goal or a supported battlepack rank.
- Create custom Anvil of Apotheosis heroes, including their archetype, origin, flaw, mount, and upgrades.
- Maintain a ledger of Glory Points and other campaign resources, including manual adjustments and rewards from battles.
- Use **Treasury** to record Glory Point expenditures. With battlepack presets enabled, **Battlepack Actions** tracks supported roster purchases against individual battles for Ascension, Blighted Wilds, and Ravaged Coast. Ravaged Coast uses the preset shard costs. Spend on rules such as weapons or spells through the purchase log and enter the chosen rules in the roster or Arcane Tome.
- Browse the profile library for available factions and units.
- Import faction rules into an existing warband if it was created before the catalogue was available or its rules were not selected during creation.

### Record battles and progression

- Log the battleplan, opponent, result, date, and aftermath notes.
- Apply Glory Point and campaign-resource changes to both participating warbands.
- Award Renown and Battle Scars to individual units.
- Add Quest Points earned during the battle.
- Work through the aftermath checklist for results, rewards, unit awards, and review. Edits are saved in the current browser and applied to the ledger on submission.
- Review a unit's complete battle and progression history.
- Use **Battle View** for round-by-round victory points and initiative, plus unit kills, casualties, and Quest Points. Open a standalone game in a separate tab for an unscheduled match.

### Track quests and campaign rules

- Create quests with objectives and optional Quest Point targets.
- Combine manually entered progress with Quest Points from recorded battles.
- Complete or forfeit quests while retaining their history.
- Import individual Battle Traits or the complete standard trait list for a faction.
- Keep standard faction Battle Traits separate from Army of Renown traits, and select the relevant Army of Renown from the import list.
- Import complete spell, prayer, and manifestation lores—or select individual entries—for each warband's Arcane Tome.
- Use both shared and faction-specific manifestation lores, and add a linked manifestation unit to the warband roster when a profile is available.
- Add custom Battle Traits, spells, prayers, manifestations, and lores alongside imported content.
- Edit imported entries after adding them, so campaign-specific changes and house rules are preserved.

### Use and print datacards

- View unit profiles, weapons, abilities, upgrades, lore, and Battle Traits as game-ready cards.
- Battle View and card previews open in Warscrolls by default. Campaign points, model count, and Renown appear immediately below Keywords when available. A saved theme choice is retained.
- Export a warband as a standalone HTML file that works offline.
- Choose which cards and abilities to include before printing.

## Saving and moving your campaign

Personal ledgers are saved in your browser. With Google sign-in, they also synchronize to protected Supabase records. Shared campaigns keep membership, map ownership, and submitted battle reports in Supabase. Older campaigns stay accessible from the Campaigns page and the portal's existing ledgers list.

Battle View keeps in-progress drafts in the browser. Shared stage battles also sync each player's victory points and initiative choices. Battle View compares both entries and warns when you advance before your opponent finishes the current round. Apply [Battle round initiative](supabase/manual/battle_round_initiative.sql) after the Supabase live battle scores migration.

For an existing shared-campaign database, apply the manual Supabase SQL in this order before deploying the new shared features. Skip the first script if player departure is already installed.

1. [Campaign membership departure](supabase/manual/campaign_membership_departure.sql)
2. [Campaign add-ons](supabase/manual/campaign_addons.sql)
3. [Campaign game features](supabase/manual/campaign_game_features.sql)
4. [Campaign buildings](supabase/manual/campaign_buildings.sql)

If a campaign changes independently in the browser and in the cloud, synchronization pauses and asks which complete version should replace the other. Export a backup before resolving a conflict when both versions need to be retained.

Use **Export backup** to download a JSON copy of the open campaign. Use **Import backup** to restore that copy as a separate campaign or move it to another browser or device.

You can also print the campaign overview from **Settings**.

## Getting started

1. Open the [Campaign Ledger](https://prizrakmihhail.github.io/campaign-ledger/).
2. Open a saved campaign, create a campaign, or import an existing JSON backup. Use **Campaign selection** on the Overview to switch campaigns.
3. Create a warband, choose its faction, and select the faction rules you want to import.
4. Add units from the profile catalogue or create custom units.
5. Use **Import faction rules** later if you want to add catalogue data to an existing warband.
6. Record battles, unit progression, resources, and quest progress as the campaign develops.

## Imported rules and profiles

The faction catalogue includes Age of Sigmar factions, unit profiles, Battle Formations, Battle Traits, Armies of Renown, spell and prayer lores, and shared or faction-specific manifestation lores and profiles. GitHub Pages publishes the checked-in catalogue by default.

The **Refresh Wahapedia catalogue** workflow checks for updates every Friday at 18:23 Tallinn time. It runs the [Wahapedia](https://wahapedia.ru/) importer and site checks, then opens or updates a pull request if the generated files differ from the default branch. Merge that pull request to publish the update. For the first run, enable **Allow GitHub Actions to create and approve pull requests** under **Settings → Actions → General**, then use **Run workflow** on the default branch to verify the setup.

If a warscroll disappears from Wahapedia, the ledger marks it **(deprecated)** in the profile library and on existing roster cards. Your units keep their saved points, names, and history. You can still view the last known profile, but it no longer appears in **Add unit** or recruitment lists. If the profile returns, it becomes available again.

Imported content is copied into your warband. You can edit or remove it without changing the catalogue, and a later catalogue refresh will not overwrite your saved customizations. Use **Import faction rules** to choose which new catalogue entries to add.

Wahapedia is an unofficial rules reference. For tournament play or rules disputes, check the current official publications and errata.

Faction emblems are Games Workshop artwork. Sources include [Explore the Mortal Realms](https://ageofsigmar.com/explore-the-mortal-realms/), the Warcry compendiums for [Chaos](https://assets.warhammer-community.com/warcry_compendium_chaos_1_eng_24.09-n5kdv9yapk.pdf) and [Destruction](https://assets.warhammer-community.com/warcry_compendium_destruction_eng_24.09-nnjlhwob88.pdf), the [Helsmiths of Hashut Warcry rules](https://assets.warhammer-community.com/eng_05-11_warcry_warband_rules_helsmiths_of_hashut-5y8crhrdjc-nxmlxqr0jf.pdf), and the [Khazalite Holds Spearhead rules](https://assets.warhammer-community.com/ger_14-10_aos_spearhead_khazalite_holds-6rcvb8pcpn-e5jp8e3nrv.pdf).

The app is designed for modern desktop and mobile browsers.
