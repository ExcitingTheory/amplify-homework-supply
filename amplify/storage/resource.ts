import { defineStorage, defineFunction } from "@aws-amplify/backend";

/**
 * Amplify Gen 2 Storage Configuration (Official Pattern)
 *
 * Implements the Gen 1 public/protected/private pattern adapted for Gen 2:
 * - public/*: Guest (unauthenticated) read + authenticated RWD (published content)
 * - protected/{entity_id}/*: Owner (entity_id) RWD + signed-in read (instructor media)
 * - private/{entity_id}/*: Owner (entity_id) RWD only (student work, unit drafts, personal materials)
 *
 * Key Patterns:
 * - use allow.guest for unauthenticated (public) access
 * - use allow.entity('identity') for owner-based access in paths
 * - use allow.authenticated for all signed-in users
 * - use allow.groups() for role-based access. It ignores {entity_id}, so a
 *   group rule on an owner path applies to every user's folder.
 * - Path permissions override parent path permissions (no inheritance)
 *
 * Integration with Data Models:
 * - File.path stores S3 path (e.g., "public/units/123-content.json")
 * - File.level indicates protection level (PUBLIC, PROTECTED, PRIVATE)
 * - Use File.owner field to track who uploaded the file
 * - Correspond to readableGroups/writableGroups in data model for group-based access
 *
 * Frontend patterns:
 * - Upload: uploadData({ path: `public/file-${id}.ext`, data })
 * - Retrieve: getUrl({ path: file.path })
 * - Delete: remove({ path: file.path })
 *
 * @see https://docs.amplify.aws/react/build-a-backend/storage/authorization/
 * @see amplify/data/resource.ts for File model schema with readableGroups/writableGroups
 */

export const storage = defineStorage({
  name: "homeworkSupplyStorage",
  access: (allow) => ({
    // Public content - guest (unauthenticated) read + authenticated full access
    // Published materials, shared resources
    "public/*": [
      allow.guest.to(["read"]),
      allow.authenticated.to(["read", "write", "delete"]),
    ],

    // Protected files - owner (entity_id) full control + all signed-in read
    // Pattern: protected/{entity_id}/*
    // Use for: instructor media that students play (unit audio, dictionary
    // audio, images, thumbnails, takes).
    // Never put student work or unit drafts here: every signed-in user can
    // read and list it. Both go in private/{entity_id}/*.
    //
    // Cognito group members get their group's IAM role instead of the
    // authenticated role, and Amplify attaches allow.entity rules to the
    // authenticated role only. Group rules cannot use the {entity_id} token, so
    // they are read-only here; owner write/delete for group roles is added in
    // amplify/backend.ts (grantGroupRolesOwnerStorageAccess). Do NOT add
    // write or delete to a group rule on this path: it would let any member of
    // that group overwrite or delete every user's files.
    "protected/{entity_id}/*": [
      allow.authenticated.to(["read"]),
      allow.entity("identity").to(["read", "write", "delete"]),
      allow
        .groups(["Admins", "Instructors", "Moderators", "Learners"])
        .to(["read"]),
    ],

    // Private files - owner (entity_id) only
    // Pattern: private/{entity_id}/*
    // Use for: student submissions and recordings, unit drafts (draft.json,
    // history/, plain.txt under units/{unitId}/), personal/instructor
    // materials, answer keys, documents, embeddings.
    // Cross-user access is mediated by Lambdas that check access before
    // generating a short-lived signed URL: getStudentSubmissionUrls (section
    // membership) for student work, getUnitDraftUrl (co-authors, the unit's
    // instructor groups, admins) for unit drafts.
    // Group roles get owner-only access in amplify/backend.ts
    // (grantGroupRolesOwnerStorageAccess). Do NOT add a group rule here: group
    // rules match every user's folder, not just the member's own.
    "private/{entity_id}/*": [
      allow.entity("identity").to(["read", "write", "delete"]),
    ],

    // Platform-wide search bundle (all instructors' content): Admins only.
    // Written exclusively by the rebuildSearchBundle Lambda. Instructor, unit
    // and section bundles have no rule here on purpose; they are served by
    // /api/search-bundle, which checks ownership or enrollment first.
    "admin/search-index/*": [allow.groups(["Admins"]).to(["read"])],

    // !! protected/units/* is intentionally NOT listed here !!
    //
    // Published unit content (protected/units/{unitId}/published.json,
    // protected/units/audio/*, protected/units/images/*, protected/units/ngrams/*)
    // is served EXCLUSIVELY via CloudFront OAC + signed cookie. There is no
    // Amplify Storage client rule for this prefix, which means:
    //   - No IAM s3:GetObject granted to Cognito identity roles for this prefix
    //   - No IAM s3:ListBucket granted — students cannot enumerate unit IDs
    //   - Direct S3 access is blocked; the CloudFront OAC service role is the
    //     only principal with GetObject on protected/units/*
    //
    // Write access for this prefix is handled exclusively by Lambda functions
    // (publishUnit, rebuildNgramIndex) using their IAM execution role, which
    // has full bucket access regardless of the Amplify storage rules.
    //
    // See: docs/CLOUDFRONT_MIGRATION_PLAN.md Phase 6
  }),
});
