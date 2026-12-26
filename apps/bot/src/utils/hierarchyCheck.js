/**
 * Vérifie la hiérarchie des rôles entre l'exécuteur, le bot et la cible
 * pour éviter les erreurs Discord (50013 Missing Permissions) et les abus.
 */
function checkRoleHierarchy(interaction, targetMember) {
  if (!targetMember) {
    return { canAct: true };
  }

  const executor = interaction.member;
  const botMember = interaction.guild.members.me;

  // Impossible de cibler le propriétaire du serveur
  if (targetMember.id === interaction.guild.ownerId) {
    return {
      canAct: false,
      reason: "Impossible d'effectuer cette action sur le **propriétaire du serveur**."
    };
  }

  // Impossible de se sanctionner soi-même
  if (targetMember.id === executor.id) {
    return {
      canAct: false,
      reason: "Vous ne pouvez pas effectuer cette action sur **vous-même**."
    };
  }

  // Vérification de l'exécuteur (sauf si c'est le propriétaire du serveur)
  if (executor.id !== interaction.guild.ownerId) {
    if (targetMember.roles.highest.position >= executor.roles.highest.position) {
      return {
        canAct: false,
        reason: "Vous ne pouvez pas sanctionner ce membre car son rôle est **supérieur ou égal** au vôtre."
      };
    }
  }

  // Vérification du bot
  if (botMember && targetMember.roles.highest.position >= botMember.roles.highest.position) {
    return {
      canAct: false,
      reason: "Je ne peux pas sanctionner ce membre car son rôle le plus élevé est **supérieur ou égal** au mien."
    };
  }

  return { canAct: true };
}

/**
 * Vérifie que l'exécuteur peut faire distribuer ce rôle par le bot : sans ce contrôle,
 * un membre du staff obtiendrait via le bot un rôle supérieur au sien.
 * @returns {Promise<string|null>} clé i18n de l'erreur, ou null si le rôle est autorisé
 */
async function getRoleGrantError(interaction, role) {
  const { guild, member } = interaction;
  if (role.managed || role.id === guild.id) return "ERRORS.GRANT_ROLE_MANAGED";

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (role.position >= botMember.roles.highest.position) return "ERRORS.GRANT_ROLE_ABOVE_BOT";

  const isOwner = member.id === guild.ownerId;
  if (!isOwner && role.position >= member.roles.highest.position) return "ERRORS.GRANT_ROLE_ABOVE_YOU";

  return null;
}

module.exports = {
  checkRoleHierarchy,
  getRoleGrantError
};
