/**
 * Every Squad field, for Lambdas that read or write squads with IAM.
 *
 * Mutations must select all of these: live updates reach a subscriber only
 * when the mutation's response includes the fields its auth filter checks
 * (memberIds, instructorGroup), and observeQuery replaces the whole squad with
 * what the mutation returned, so a field left out would blank in the app.
 */
export const SQUAD_FIELDS = `id name sectionID learnerGroup instructorGroup memberIds owner totalXP description crestSvg featuredImage
  members { studentId role joinedAt avatarStyle avatarOverrides avatarSeed }
  posts { authorId title data createdAt }
  recaps { challengeId challengeTitle recap rivalSquadId rivalSquadName performance generatedAt }
  _version _lastChangedAt _deleted createdAt updatedAt`;
