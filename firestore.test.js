const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_uid_123";
const BOB_UID = "bob_uid_456";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write profiles, albums, or media items", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const now = new Date(Date.now() - 1000);

  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .get()
  );
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("item_1")
      .set({
        userId: ALICE_UID,
        localItemId: "local_1",
        title: "Beach.jpg",
        mediaType: "IMAGE",
        mimeType: "image/jpeg",
        albumName: "Camera Roll",
        fileSizeBytes: 1024,
        width: 1920,
        height: 1080,
        durationMs: 0,
        favorite: false,
        deviceOrigin: "Mobile",
        localFileName: "beach.jpg",
        createdAt: now,
        updatedAt: now,
        backedUpAt: now,
      })
  );
});

test("Owner can create and update user profile; cross-user and list access are denied", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const created = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      email: "alice@example.com",
      displayName: "Alice",
      autoBackupEnabled: true,
      totalBackedUpCount: 0,
      totalBackedUpBytes: 0,
      createdAt: created,
      updatedAt: created,
    })
  );

  // Partial update allowed keys only
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      autoBackupEnabled: false,
      totalBackedUpCount: 3,
      totalBackedUpBytes: 4096,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Immutable createdAt mutation rejected
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Listing /users collection denied
  await assertFails(aliceDb.collection("users").get());

  // Cross-user read/write denied
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).update({
      displayName: "Hijacked",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Owner can create, update, list, and delete albums; cross-user and invalid payloads fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const created = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("albums")
      .doc("album_travel")
      .set({
        userId: ALICE_UID,
        name: "Travel 2026",
        description: "Photos from desktop & phone",
        itemCount: 4,
        createdAt: created,
        updatedAt: created,
      })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("albums").get()
  );

  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("albums")
      .doc("album_travel")
      .update({
        name: "Summer Trips",
        itemCount: 5,
        updatedAt: new Date(Date.now() - 1000),
      })
  );

  // Cross-user read/list/delete denied
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("albums").get()
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("albums")
      .doc("album_travel")
      .delete()
  );

  // Invalid doc ID rejected
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("albums")
      .doc("bad id with spaces!")
      .set({
        userId: ALICE_UID,
        name: "Bad",
        itemCount: 0,
        createdAt: created,
        updatedAt: created,
      })
  );
});

test("Owner can backup, update, list, and delete media items; @DocumentId id key, future timestamps, and cross-user access fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const created = new Date(Date.now() - 5000);

  // Kotlin-aligned mediaItem payload (no `id` key, optional preview omitted if null)
  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_001")
      .set({
        userId: ALICE_UID,
        localItemId: "local_uuid_001",
        title: "Sunset_Desktop.jpg",
        mediaType: "IMAGE",
        mimeType: "image/jpeg",
        albumName: "Desktop Imports",
        fileSizeBytes: 245012,
        width: 1920,
        height: 1080,
        durationMs: 0,
        favorite: true,
        deviceOrigin: "Desktop",
        localFileName: "sunset_desktop.jpg",
        thumbnailBase64: "dGh1bWI=",
        previewBase64: "cHJldmlldw==",
        createdAt: created,
        updatedAt: created,
        backedUpAt: created,
      })
  );

  // Kotlin query on subcollection
  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .orderBy("createdAt", "desc")
      .get()
  );

  // Partial update preserving createdAt, localItemId, userId
  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_001")
      .update({
        title: "Golden_Sunset.jpg",
        albumName: "Favorites",
        favorite: false,
        updatedAt: new Date(Date.now() - 1000),
      })
  );

  // Reject payload containing `@DocumentId` "id" field
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_002")
      .set({
        id: "media_002",
        userId: ALICE_UID,
        localItemId: "local_uuid_002",
        title: "Clip.mp4",
        mediaType: "VIDEO",
        mimeType: "video/mp4",
        albumName: "Camera Roll",
        fileSizeBytes: 5400000,
        width: 1280,
        height: 720,
        durationMs: 12000,
        favorite: false,
        deviceOrigin: "Mobile",
        localFileName: "clip.mp4",
        createdAt: created,
        updatedAt: created,
        backedUpAt: created,
      })
  );

  // Reject future timestamp spoofing
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_003")
      .set({
        userId: ALICE_UID,
        localItemId: "local_uuid_003",
        title: "Future.jpg",
        mediaType: "IMAGE",
        mimeType: "image/jpeg",
        albumName: "Camera Roll",
        fileSizeBytes: 1000,
        width: 800,
        height: 600,
        durationMs: 0,
        favorite: false,
        deviceOrigin: "Mobile",
        localFileName: "future.jpg",
        createdAt: new Date(Date.now() + 60000),
        updatedAt: created,
        backedUpAt: created,
      })
  );

  // Reject invalid mediaType
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_004")
      .set({
        userId: ALICE_UID,
        localItemId: "local_uuid_004",
        title: "BadType.txt",
        mediaType: "AUDIO",
        mimeType: "audio/mp3",
        albumName: "Camera Roll",
        fileSizeBytes: 1000,
        width: 0,
        height: 0,
        durationMs: 0,
        favorite: false,
        deviceOrigin: "Mobile",
        localFileName: "bad.mp3",
        createdAt: created,
        updatedAt: created,
        backedUpAt: created,
      })
  );

  // Reject cross-user access
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("mediaItems").get()
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_001")
      .delete()
  );

  // Owner delete succeeds
  await assertSucceeds(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("mediaItems")
      .doc("media_001")
      .delete()
  );
});
