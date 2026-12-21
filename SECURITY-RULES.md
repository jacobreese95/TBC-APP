# TBC-APP security rules (draft, not deployed)

Branch \`security/firestore-rules\`. These files add Firestore and Storage security rules for Firebase project \`tbc-app-60125\`, plus emulator tests. **Nothing here is deployed.** Deploying is Jacob's manual step (see the end of this file).

## Admin detection
\`isAdmin()\` is true when either:
1. the custom claim \`request.auth.token.admin == true\` (preferred), or
2. transitionally, \`users/{uid}.role == 'admin'\` and \`approved == true\`.

The transitional path is safe only because these rules stop non-admins from writing \`role\` and \`approved\`. Its drawbacks: every check costs a document read, and admin status lives in data the app edits. Once claims are set for every admin, remove path 2.

Setting claims needs the Admin SDK (a service account) in a trusted local script or a Cloudflare Worker. Cloud Functions aren't available on the Spark plan. Any Worker that performs admin actions must verify the Firebase ID token server-side and check the \`admin\` claim or the admin role itself.

## firestore.rules, by collection
- **Default:** deny everything not listed.
- **users/{uid}**
  - Get: your own doc, an admin, or an approved member reading an approved profile.
  - List: admins can list all. Approved members can only run queries limited to \`approved == true\`.
  - Create: a user can create only their own doc, with \`approved == false\`, \`role\` absent or \`'member'\`, and empty \`leaderOf\`/\`ministries\`. Admins can create any profile.
  - Update by the owner: cannot touch \`approved\`, \`role\`, \`leaderOf\`, \`ministries\`, \`admin\`, or \`isAdmin\`. Only these fields are allowed: name, email, phone, address, birthday, churchJoinedYear/Date, photoURL/photoPath/photoUpdatedAt, theme, songs, websiteHome, chatReads, dmReads, fcmTokens, reminderPrefs. Field types and lengths are checked.
  - Update by others: music leaders and admins may update only \`musicGroupIds\`, \`musicGroupNames\`, and \`songs\` on member profiles, because the app mirrors group membership there.
  - Update of privilege fields, and delete: admin only.
- **users/{uid}/savedMusicGroups, fcmTokens, reads:** owner only.
- **events**
  - Read: approved members. Without login, only docs with an explicit \`public == true\`.
  - Create, edit, delete: admin, or an approved leader whose \`leaderOf\` includes the event's ministry. \`createdByUid\` must be the caller on create.
  - Volunteer reply: an approved user who is \`assignedToUid\` or \`songLeadUid\` may change \`assignmentStatus\` (\`available\`/\`unavailable\`/\`pending\`). The song lead may also change \`song\` and \`title\`, which is what \`respondRequest()\` writes.
- **scheduleRequests**
  - Read: the assignee, the creator, or any leader/admin.
  - Create and delete: leaders/admins.
  - Update: the assignee may change only \`status\`, \`respondedAt\`, and \`song\`. Leaders/admins may update anything. The recurrence UI also moves request dates, which leaders/admins do.
- **chats/{room}/messages:** read and post only if the room is \`Whole Church\`, is in your \`ministries\` or \`leaderOf\`, or you are an admin. \`uid\` must be the caller. Text must be 1–4000 characters. Delete: the author or an admin.
- **chats/{room}/reads/{uid}:** room members can read. Only the owner writes their own receipt.
- **conversations/{cid}** (DMs)
  - \`cid\` must equal the two sorted participant UIDs joined by \`__\`. Participants must be approved. Only participants can read.
  - \`participants\` cannot change.
- **conversations/{cid}/messages:** participants only. \`senderId\` must be the caller. Messages cannot be edited.
- **conversations/{cid}/reads/{uid}:** participants can read. Only the owner writes.
- **messages/{id}** (compat-mode DMs): only participants can read. Create requires \`kind == 'dm'\`, \`senderId == caller\`, and the caller among the 2 participants.
- **photos:** approved members read. Create requires \`uploadedByUid == caller\`. Update and delete: the uploader or an admin.
- **musicGroups:** approved members read. Music leaders and admins write.
- **soulWinningLeads:** approved members read and create their own. Update and delete: the creator or a Soul Winning leader/admin.
- **soulWinningTerritories:** approved members read. Soul Winning leaders/admins manage. An assigned member may update only \`assignedPeople\`, which holds their \`responseStatus\`.
- **soulWinningAssignments:** the assignee, the creator, or a manager can read. Managers create and delete. The assignee may update only \`status\` and \`respondedAt\`.
- **settings/*:** approved members read. Admins write.
- **website/home:** public read. Admin-only write.

## storage.rules
- **profile-pics/{uid}/avatar.jpg**
  - Read: approved members, or the owner.
  - Write: the owner (pending users included, because \`profile.html\` is open to them) or an admin.
  - Limits: image/jpeg, png, webp, gif, heic, or heif; under 5 MB. SVG is refused.
  - Delete: the owner or an admin.
- **church-photos/{uid}/*:** approved members read. Approved owner or admin writes. Same image types, under 8 MB. Delete: the uploader or an admin.
- **Everything else:** denied.

## Tests
\`\`\`bash
cd tests/rules && npm install
npm test        # = firebase emulators:exec --project demo-tbc --only firestore,storage "node rules.test.cjs"
\`\`\`
Java 11+ is required. The tests use the demo project \`demo-tbc\` and never touch \`tbc-app-60125\`.

Latest local run: **160 tests, 160 passed, 0 failed.** They cover:
- self-approve and self-promote denied, including create-as-admin;
- admin and claim-admin approval allowed;
- cross-ministry chat denied;
- own volunteer reply allowed and others' denied;
- public events readable without login, private events denied;
- conversations, reads, and fcmTokens scoped;
- Storage size, type, and ownership limits.

## App code paths that break or change under these rules
1. **Admin panel user list** (\`admin-app.js\` \`db.collection('users').get()\`): still works for admins. The transitional admin check needs the admin's own doc to have \`approved == true\`.
2. **Directory and pickers** (\`directory.html\`, \`music-groups.html\`, \`calendar-app-part1a2.js\`, \`comms.js\`): they query \`where('approved','==',true)\`, which is allowed. \`comms.js\` falls back to listing all users if that query fails. That fallback will be denied for non-admins, which is fine as long as the approved query works.
3. **Approving test accounts:** \`approve.mjs\` has each account write its own \`approved\`/\`role\`. It will now fail. Test accounts must be approved by an admin.
4. **Volunteer reply by a group member who is not \`assignedToUid\` or \`songLeadUid\`:** denied. Firestore rules cannot search inside the \`assignedPeople\` list of maps. To allow every group member, the app should store an \`assignedUids\` array on the event.
5. **Song lead reply:** allowed only when \`songLeadUid\` is set on the event.
6. **Public events page** (\`events.html\`): it queries \`where('public','==',true)\`, which works without login. Its fallback query \`where('ministry','==','Whole Church')\` is denied without login. Legacy Whole Church events without a \`public\` field are not public until they are marked \`public: true\`.
7. **Public event documents are returned whole.** Rules cannot hide fields, so a public event exposes \`assignedPeople\`, \`assignedToName\`, and similar fields to anonymous readers. Use the Worker's \`/api/public-events\` (\`publicSafeEvent\`) for anonymous visitors, or keep personal fields off public events.
8. **Per-occurrence \`exceptions.<date>.public\`:** rules can only check the series-level \`public\` flag.
9. **Compat-mode comms:** the conversations query succeeds (empty is fine), so comms switches to \`conversations\` mode. Compat reads of other users' top-level \`messages\` are denied to non-participants, which is intended. Compat push tokens and read receipts stored on the user doc (\`fcmTokens\`, \`dmReads\`, \`chatReads\`) are still readable by approved members who can read that profile.
10. **Cross-user \`songs\` update** (\`calendar-app-part2.js:67\`, which adds a song to the assigned song lead's profile): allowed only for music leaders and admins. Leaders of other ministries who schedule music would be denied, and the code already catches that error.
11. **Main website editor** (\`site-content.js\`): a non-admin's write to \`website/home\` is denied. Their own \`users/{uid}.websiteHome\` copy still saves, and the editor reports success if either write succeeds.
12. **Storage profile pictures:** the client allows up to 15 MB before resizing. Uploads are resized client-side, but anything still over 5 MB will be refused.
13. **Chat rooms:** a leader whose \`leaderOf\` names a room can use it even if it isn't in \`ministries\`. Unknown room ids are denied to non-admins.

## Deploy (Jacob, manual, later)
Before deploying, export the currently deployed rules from the Firebase console (Firestore > Rules, and Storage > Rules) and save them, so you can roll back.

CLI, from the repo root on this branch, after \`firebase login\`:
\`\`\`bash
firebase deploy --only firestore:rules,storage --project tbc-app-60125
\`\`\`

Console alternative:
1. Firebase console > project tbc-app-60125 > Firestore Database > Rules. Paste \`firestore.rules\` and click **Publish**.
2. Storage > Rules. Paste \`storage.rules\` and click **Publish**.

After deploying, smoke-test these: sign up, admin approval, directory, calendar, a volunteer reply, a ministry chat, a DM, a photo upload, and the public events page.
