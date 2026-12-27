const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
} = require("discord.js");
const GuildConfiguration = require("../../models/GuildConfiguration");
const logger = require("../../utils/logger");
const { getRoleGrantError } = require("../../utils/hierarchyCheck");
const { COLORS, createSparkyEmbed } = require("../../utils/theme");

const LOG_CHANNEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
];

module.exports = {
  category: "Setup",
  data: new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Configuration générale et salons du serveur")
    .setDescriptionLocalizations({
      fr: "Configuration générale et salons du serveur",
      "en-US": "General server setup and channel configuration",
      "es-ES": "Configuración general del servidor y canales",
    })
    .setDefaultMemberPermissions(BigInt(PermissionFlagsBits.ManageGuild))
    .addSubcommand((sub) =>
      sub
        .setName("status")
        .setDescription("Affiche l'état de la configuration actuelle du serveur")
        .setDescriptionLocalizations({
          fr: "Affiche l'état de la configuration actuelle du serveur",
          "en-US": "Display current server configuration status",
          "es-ES": "Muestra el estado de la configuración actual",
        }),
    )
    .addSubcommand((sub) =>
      sub
        .setName("welcome")
        .setDescription("Définir ou désactiver le salon des messages de bienvenue")
        .setDescriptionLocalizations({
          fr: "Définir ou désactiver le salon des messages de bienvenue",
          "en-US": "Set or disable the welcome announcement channel",
          "es-ES": "Definir o desactivar el canal de bienvenida",
        })
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Salon textuel de bienvenue (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              fr: "Salon textuel de bienvenue (laisser vide pour désactiver)",
              "en-US": "Text channel for welcome messages (leave empty to disable)",
              "es-ES": "Canal de texto de bienvenida (dejar vacío para desactivar)",
            })
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("leave")
        .setDescription("Définir ou désactiver le salon des messages de départ")
        .setDescriptionLocalizations({
          fr: "Définir ou désactiver le salon des messages de départ",
          "en-US": "Set or disable the member departure channel",
          "es-ES": "Definir o desactivar el canal de despedidas",
        })
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Salon textuel de départ (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              fr: "Salon textuel de départ (laisser vide pour désactiver)",
              "en-US": "Text channel for departure messages (leave empty to disable)",
              "es-ES": "Canal de texto de despedida (dejar vacío para desactivar)",
            })
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("autorole")
        .setDescription("Définir ou désactiver le rôle attribué automatiquement aux nouveaux membres")
        .setDescriptionLocalizations({
          fr: "Définir ou désactiver le rôle attribué automatiquement aux nouveaux membres",
          "en-US": "Set or disable auto-role assigned to new members",
          "es-ES": "Definir o desactivar el rol automático para nuevos miembros",
        })
        .addRoleOption((opt) =>
          opt
            .setName("role")
            .setDescription("Rôle Discord à attribuer (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              fr: "Rôle Discord à attribuer (laisser vide pour désactiver)",
              "en-US": "Discord role to assign (leave empty to disable)",
              "es-ES": "Rol de Discord a asignar (dejar vacío para desactivar)",
            })
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("language")
        .setDescription("Changer la langue du bot sur ce serveur")
        .setDescriptionLocalizations({
          fr: "Changer la langue du bot sur ce serveur",
          "en-US": "Change bot language on this server",
          "es-ES": "Cambiar el idioma del bot en este servidor",
        })
        .addStringOption((opt) =>
          opt
            .setName("lang")
            .setDescription("Langue de réponse du bot")
            .setDescriptionLocalizations({
              fr: "Langue de réponse du bot",
              "en-US": "Bot response language",
              "es-ES": "Idioma de respuesta del bot",
            })
            .setRequired(true)
            .addChoices(
              { name: "🇫🇷 Français", value: "fr" },
              { name: "🇬🇧 English", value: "en" },
              { name: "🇪🇸 Español", value: "es" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("tempvoice")
        .setDescription("Définir ou désactiver le salon hub pour les salons vocaux temporaires")
        .setDescriptionLocalizations({
          fr: "Définir ou désactiver le salon hub pour les salons vocaux temporaires",
          "en-US": "Set or disable the creator voice hub for temporary voice rooms",
          "es-ES": "Definir o desactivar el canal hub para salas de voz temporales",
        })
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Salon vocal créateur (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              fr: "Salon vocal créateur (laisser vide pour désactiver)",
              "en-US": "Voice channel hub (leave empty to disable)",
              "es-ES": "Canal de voz creador (dejar vacío para desactivar)",
            })
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("logs")
        .setDescription("Choisir le salon des logs du serveur (messages, arrivées, départs, rôles)")
        .setDescriptionLocalizations({
          "en-US": "Choose the server log channel (messages, joins, leaves, roles)",
          "es-ES": "Elegir el canal de registros (mensajes, entradas, salidas, roles)",
        })
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Salon réservé au staff (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              "en-US": "Staff-only channel (leave empty to disable)",
              "es-ES": "Canal reservado al staff (dejar vacío para desactivar)",
            })
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(false),
        )
        .addBooleanOption((opt) =>
          opt
            .setName("messages")
            .setDescription("Messages supprimés et modifiés (activé par défaut)")
            .setDescriptionLocalizations({
              "en-US": "Deleted and edited messages (on by default)",
              "es-ES": "Mensajes eliminados y editados (activado por defecto)",
            })
            .setRequired(false),
        )
        .addBooleanOption((opt) =>
          opt
            .setName("membres")
            .setDescription("Arrivées et départs (activé par défaut)")
            .setDescriptionLocalizations({
              "en-US": "Joins and leaves (on by default)",
              "es-ES": "Entradas y salidas (activado por defecto)",
            })
            .setRequired(false),
        )
        .addBooleanOption((opt) =>
          opt
            .setName("roles")
            .setDescription("Changements de rôles (activé par défaut)")
            .setDescriptionLocalizations({
              "en-US": "Role changes (on by default)",
              "es-ES": "Cambios de roles (activado por defecto)",
            })
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("counting")
        .setDescription("Choisir le salon du jeu du compteur (les autres messages y sont supprimés)")
        .setDescriptionLocalizations({
          "en-US": "Choose the counting game channel (other messages are deleted there)",
          "es-ES": "Elegir el canal del juego de contar (los demás mensajes se eliminan)",
        })
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Salon textuel du compteur (laisser vide pour désactiver)")
            .setDescriptionLocalizations({
              "en-US": "Counting text channel (leave empty to disable)",
              "es-ES": "Canal de texto para contar (dejar vacío para desactivar)",
            })
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("minecraft")
        .setDescription("Lier ou configurer le serveur Minecraft de cette communauté")
        .setDescriptionLocalizations({
          fr: "Lier ou configurer le serveur Minecraft de cette communauté",
          "en-US": "Link or configure the Minecraft server for this community",
          "es-ES": "Vincular o configurar el servidor de Minecraft de esta comunidad",
        })
        .addStringOption((opt) =>
          opt
            .setName("ip")
            .setDescription("Adresse IP ou nom de domaine du serveur Minecraft")
            .setDescriptionLocalizations({
              fr: "Adresse IP ou nom de domaine du serveur Minecraft",
              "en-US": "Minecraft server IP address or domain name",
              "es-ES": "Dirección IP o nombre de dominio del servidor de Minecraft",
            })
            .setRequired(false),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("port")
            .setDescription("Port du serveur Minecraft (par défaut: 25565)")
            .setDescriptionLocalizations({
              fr: "Port du serveur Minecraft (par défaut: 25565)",
              "en-US": "Minecraft server port (default: 25565)",
              "es-ES": "Puerto del servidor de Minecraft (por defecto: 25565)",
            })
            .setMinValue(1)
            .setMaxValue(65535)
            .setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName("nom")
            .setDescription("Nom d'affichage du serveur (ex: Uchronie)")
            .setDescriptionLocalizations({
              fr: "Nom d'affichage du serveur (ex: Uchronie)",
              "en-US": "Display name of the server (e.g. Survival, Uchronie)",
              "es-ES": "Nombre para mostrar del servidor (ej. Uchronie)",
            })
            .setRequired(false),
        )
        .addBooleanOption((opt) =>
          opt
            .setName("actif")
            .setDescription("Activer ou désactiver l'intégration Minecraft sur ce Discord")
            .setDescriptionLocalizations({
              fr: "Activer ou désactiver l'intégration Minecraft sur ce Discord",
              "en-US": "Enable or disable Minecraft integration on this Discord",
              "es-ES": "Habilitar o deshabilitar la integración de Minecraft en este Discord",
            })
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("counters")
        .setDescription("Configurer les salons statistiques vocaux en direct (membres, joueurs Minecraft)")
        .setDescriptionLocalizations({
          fr: "Configurer les salons statistiques vocaux en direct (membres, joueurs Minecraft)",
          "en-US": "Configure live voice statistics counters (members, Minecraft players)",
        })
        .addChannelOption((opt) =>
          opt
            .setName("membres")
            .setDescription("Salon vocal pour le nombre total de membres")
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(false)
        )
        .addChannelOption((opt) =>
          opt
            .setName("minecraft")
            .setDescription("Salon vocal pour les joueurs en ligne sur Minecraft")
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(false)
        )
        .addBooleanOption((opt) =>
          opt
            .setName("actif")
            .setDescription("Activer ou désactiver les salons statistiques")
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("rolesync")
        .setDescription("Lier un rôle Discord à un grade Minecraft (LuckPerms via RCON)")
        .setDescriptionLocalizations({
          fr: "Lier un rôle Discord à un grade Minecraft (LuckPerms via RCON)",
          "en-US": "Link a Discord role to a Minecraft group (LuckPerms via RCON)",
        })
        .addRoleOption((opt) =>
          opt
            .setName("role")
            .setDescription("Rôle Discord (via le sélecteur Discord)")
            .setRequired(false)
        )
        .addStringOption((opt) =>
          opt
            .setName("nom_ou_id")
            .setDescription("Nom (recherche sans police spéciale) ou ID du rôle Discord")
            .setAutocomplete(true)
            .setRequired(false)
        )
        .addStringOption((opt) =>
          opt
            .setName("grade")
            .setDescription("Nom du groupe LuckPerms (ex: vip, hero, legende)")
            .setRequired(false)
        )
        .addBooleanOption((opt) =>
          opt
            .setName("supprimer")
            .setDescription("Supprimer cette liaison au lieu de l'ajouter")
            .setRequired(false)
        )
    ),

  async autocomplete(interaction) {
    try {
      const focused = interaction.options.getFocused(true);
      if (focused.name === "nom_ou_id") {
        const search = (focused.value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const roles = interaction.guild?.roles.cache ? Array.from(interaction.guild.roles.cache.values()) : [];
        const choices = roles
          .filter((r) => r.id !== interaction.guild.id && !r.managed)
          .filter((r) => {
            if (!search) return true;
            const cleanName = r.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
            return cleanName.includes(search) || r.id.includes(search);
          })
          .sort((a, b) => b.position - a.position)
          .slice(0, 25)
          .map((r) => ({
            name: `${r.name} (${r.id})`.slice(0, 100),
            value: r.id,
          }));
        return interaction.respond(choices);
      }
    } catch {
      // Ignorer silencieusement les erreurs d'autocomplétion
    }
  },

  async execute(interaction) {
    try {
      const subcommand = interaction.options.getSubcommand();
      let config = await GuildConfiguration.findOne({
        guildId: interaction.guildId,
      });

      if (!config) {
        config = new GuildConfiguration({ guildId: interaction.guildId });
      }

      if (subcommand === "status") {
        const welcome = config.welcomeChannel
          ? `<#${config.welcomeChannel}>`
          : "❌ Désactivé";
        const leave = config.leaveChannel
          ? `<#${config.leaveChannel}>`
          : "❌ Désactivé";
        const autorole = config.autoRole
          ? `<@&${config.autoRole}>`
          : "❌ Désactivé";
        const tempvoice = config.vocChannelId
          ? `<#${config.vocChannelId}>`
          : "❌ Désactivé";
        const counting = config.counting?.channelId && config.counting.enabled !== false
          ? `<#${config.counting.channelId}>`
          : "❌ Désactivé";
        const langMap = { fr: "🇫🇷 Français", en: "🇬🇧 English", es: "🇪🇸 Español" };
        const lang = langMap[config.language] || config.language || "🇫🇷 Français";
        const mcStatus =
          config.minecraft?.enabled && config.minecraft?.ip
            ? `✅ **${config.minecraft.name || "Minecraft"}** (\`${config.minecraft.ip}${config.minecraft.port && config.minecraft.port !== 25565 ? `:${config.minecraft.port}` : ""}\`)`
            : "❌ Non configuré / Désactivé";
        const voiceCountersStatus = config.voiceCounters?.enabled
          ? `🟢 Activé (${config.voiceCounters.memberChannelId ? `<#${config.voiceCounters.memberChannelId}>` : "Membres"} / ${config.voiceCounters.mcChannelId ? `<#${config.voiceCounters.mcChannelId}>` : "MC"})`
          : "❌ Désactivé";
        const roleSyncCount = Array.isArray(config.minecraft?.roleSync) ? config.minecraft.roleSync.length : 0;
        const roleSyncStatus = roleSyncCount > 0 ? `🟢 ${roleSyncCount} liaison(s)` : "❌ Aucune liaison";

        const embed = createSparkyEmbed({
          title: "⚙️ Configuration Générale du Serveur",
          description:
            "Voici les paramètres de salons et rôles automatiques actuellement configurés sur ce serveur.\n" +
            "Modifiez-les avec `/setup <subcommand>` ou via le [Panel Web](https://sparcky.matteoriviere.fr).",
          color: COLORS.PRIMARY,
          fields: [
            { name: "👋 Salon de Bienvenue", value: welcome, inline: true },
            { name: "🚪 Salon de Départ", value: leave, inline: true },
            { name: "🎭 Rôle Automatique (Auto-Role)", value: autorole, inline: true },
            { name: "🔊 Salons Vocaux Temporaires", value: tempvoice, inline: true },
            { name: "🗒️ Logs du Serveur", value: config.serverLogs?.channelId ? `<#${config.serverLogs.channelId}>` : "❌ Désactivé", inline: true },
            { name: "🔢 Jeu du Compteur", value: counting, inline: true },
            { name: "🌐 Langue du Bot", value: lang, inline: true },
            { name: "⛏️ Serveur Minecraft", value: mcStatus, inline: true },
            { name: "📊 Salons Statistiques (Counters)", value: voiceCountersStatus, inline: true },
            { name: "🔗 Synchronisation Grades MC", value: roleSyncStatus, inline: true },
          ],
        });

        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "welcome") {
        const channel = interaction.options.getChannel("channel");
        config.welcomeChannel = channel ? channel.id : null;
        await config.save();

        const embed = createSparkyEmbed({
          title: "👋 Salon de Bienvenue Mis à Jour",
          description: channel
            ? `Les nouveaux membres seront désormais accueillis dans ${channel} !`
            : "Les messages de bienvenue ont été **désactivés**.",
          color: channel ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "leave") {
        const channel = interaction.options.getChannel("channel");
        config.leaveChannel = channel ? channel.id : null;
        await config.save();

        const embed = createSparkyEmbed({
          title: "🚪 Salon de Départ Mis à Jour",
          description: channel
            ? `Les départs de membres seront annoncés dans ${channel} !`
            : "Les annonces de départ ont été **désactivées**.",
          color: channel ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "autorole") {
        const role = interaction.options.getRole("role");
        const grantError = role ? await getRoleGrantError(interaction, role) : null;
        if (grantError) {
          return interaction.reply({ content: await interaction.t(grantError), ephemeral: true });
        }
        config.autoRole = role ? role.id : null;
        await config.save();

        const embed = createSparkyEmbed({
          title: "🎭 Rôle Automatique Mis à Jour",
          description: role
            ? `Le rôle ${role} sera automatiquement attribué aux nouveaux membres arrivants !`
            : "L'attribution automatique de rôle a été **désactivée**.",
          color: role ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "language") {
        const lang = interaction.options.getString("lang");
        config.language = lang;
        await config.save();

        const langLabels = { fr: "🇫🇷 Français", en: "🇬🇧 English", es: "🇪🇸 Español" };
        const embed = createSparkyEmbed({
          title: "🌐 Langue Modifiée",
          description: `La langue du bot a été définie sur **${langLabels[lang] || lang}** pour ce serveur.`,
          color: COLORS.SUCCESS,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "tempvoice") {
        const channel = interaction.options.getChannel("channel");
        config.vocChannelId = channel ? channel.id : null;
        await config.save();

        const embed = createSparkyEmbed({
          title: "🔊 Salons Vocaux Temporaires Mis à Jour",
          description: channel
            ? `Le salon ${channel} est désormais le salon créateur de vocaux temporaires.`
            : "Le système de salons vocaux temporaires a été **désactivé**.",
          color: channel ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "logs") {
        const channel = interaction.options.getChannel("channel");
        const canPost = channel?.permissionsFor(interaction.client.user)?.has(LOG_CHANNEL_PERMISSIONS);
        if (channel && !canPost) {
          return interaction.reply({ content: await interaction.t("SERVER_LOGS.SETUP.NO_ACCESS", { channel: `${channel}` }), ephemeral: true });
        }

        config.set("serverLogs", {
          channelId: channel?.id ?? null,
          messages: interaction.options.getBoolean("messages") ?? true,
          members: interaction.options.getBoolean("membres") ?? true,
          roles: interaction.options.getBoolean("roles") ?? true,
        });
        await config.save();

        const isPublic = channel?.permissionsFor(interaction.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel);
        const lines = [await interaction.t(`SERVER_LOGS.SETUP.${channel ? "ENABLED" : "DISABLED"}`, { channel: `${channel}` })];
        if (isPublic) lines.push(await interaction.t("SERVER_LOGS.SETUP.PUBLIC_WARNING"));
        const embed = createSparkyEmbed({
          title: await interaction.t("SERVER_LOGS.SETUP.TITLE"),
          description: lines.join("\n\n"),
          color: channel && !isPublic ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "counting") {
        const channel = interaction.options.getChannel("channel");
        config.set("counting.channelId", channel ? channel.id : null);
        config.set("counting.enabled", Boolean(channel));
        await config.save();

        const embed = createSparkyEmbed({
          title: "🔢 Jeu du Compteur Mis à Jour",
          description: channel
            ? `Le jeu du compteur se joue désormais dans ${channel}. Les messages qui ne sont pas des nombres y seront supprimés.`
            : "Le jeu du compteur a été **désactivé**.",
          color: channel ? COLORS.SUCCESS : COLORS.WARNING,
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "minecraft") {
        const ip = interaction.options.getString("ip");
        const port = interaction.options.getInteger("port");
        const name = interaction.options.getString("nom");
        const actif = interaction.options.getBoolean("actif");

        if (!config.minecraft) {
          config.minecraft = {
            enabled: false,
            ip: null,
            port: 25565,
            name: "Serveur Minecraft",
            bedrock: false,
            statusChannelId: null,
            statusMessageId: null,
          };
        }

        // Si explicitement désactivé ou si aucune IP passée et aucune IP existante
        if (actif === false || (!ip && actif === undefined && !config.minecraft.ip)) {
          config.minecraft.enabled = false;
          if (ip === null && actif === false) {
            config.minecraft.ip = null;
          }
          await config.save();

          const embed = createSparkyEmbed({
            title: "⛏️ Intégration Minecraft Désactivée",
            description: "L'intégration du serveur Minecraft a été **désactivée** pour ce serveur Discord.",
            color: COLORS.WARNING,
          });
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        // Le mot de passe RCON enregistré serait envoyé à la nouvelle adresse
        const redirectsRcon = ip && config.minecraft.rconPassword && ip.trim() !== config.minecraft.ip;
        if (redirectsRcon && !interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: await interaction.t("ERRORS.MINECRAFT_ADMIN_ONLY"), ephemeral: true });
        }

        if (ip) config.minecraft.ip = ip.trim();
        if (port) config.minecraft.port = port;
        if (name) config.minecraft.name = name.trim();
        if (actif !== null && actif !== undefined) {
          config.minecraft.enabled = actif;
        } else if (config.minecraft.ip) {
          config.minecraft.enabled = true;
        }

        await config.save();

        const embed = createSparkyEmbed({
          title: "⛏️ Serveur Minecraft Configuré avec Succès",
          description:
            `Les informations du serveur Minecraft ont été enregistrées pour votre serveur Discord !\n` +
            `Vos membres peuvent désormais utiliser \`/mcstatus\` pour afficher son statut en direct.`,
          color: COLORS.SUCCESS,
          fields: [
            { name: "Nom", value: config.minecraft.name || "Serveur Minecraft", inline: true },
            { name: "Adresse IP", value: `\`${config.minecraft.ip}\``, inline: true },
            { name: "Port", value: `\`${config.minecraft.port || 25565}\``, inline: true },
            { name: "État", value: config.minecraft.enabled ? "🟢 Activé" : "🔴 Désactivé", inline: true },
          ],
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "counters") {
        const memberChannel = interaction.options.getChannel("membres");
        const mcChannel = interaction.options.getChannel("minecraft");
        const actif = interaction.options.getBoolean("actif");

        if (!config.voiceCounters) {
          config.voiceCounters = { enabled: false, memberChannelId: null, mcChannelId: null };
        }

        if (memberChannel) config.voiceCounters.memberChannelId = memberChannel.id;
        if (mcChannel) config.voiceCounters.mcChannelId = mcChannel.id;
        if (actif !== null && actif !== undefined) {
          config.voiceCounters.enabled = actif;
        } else if (config.voiceCounters.memberChannelId || config.voiceCounters.mcChannelId) {
          config.voiceCounters.enabled = true;
        }

        await config.save();

        const { updateVoiceCounters } = require("../../utils/counterUtils");
        updateVoiceCounters(interaction.client, interaction.guildId).catch(() => {});

        const embed = createSparkyEmbed({
          title: "📊 Salons Statistiques Vocaux (Voice Counters)",
          description: "La configuration des salons statistiques a bien été mise à jour ! Ils se rafraîchissent automatiquement toutes les 5 minutes.",
          color: COLORS.SUCCESS,
          fields: [
            {
              name: "👥 Salon Membres",
              value: config.voiceCounters.memberChannelId ? `<#${config.voiceCounters.memberChannelId}>` : "*Non défini*",
              inline: true,
            },
            {
              name: "🟢 Salon Minecraft",
              value: config.voiceCounters.mcChannelId ? `<#${config.voiceCounters.mcChannelId}>` : "*Non défini*",
              inline: true,
            },
            {
              name: "État",
              value: config.voiceCounters.enabled ? "🟢 Activé" : "🔴 Désactivé",
              inline: true,
            },
          ],
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (subcommand === "rolesync") {
        let role = interaction.options.getRole("role");
        const roleInput = interaction.options.getString("nom_ou_id");
        const rawGrade = interaction.options.getString("grade");
        const grade = rawGrade ? rawGrade.toLowerCase().trim() : null;
        const supprimer = interaction.options.getBoolean("supprimer") || false;

        if (!config.minecraft) {
          config.minecraft = { enabled: true, roleSync: [] };
        }
        if (!Array.isArray(config.minecraft.roleSync)) {
          config.minecraft.roleSync = [];
        }

        // Tenter de résoudre le rôle via nom_ou_id si pas fourni via l'option role
        if (!role && roleInput) {
          const trimmed = roleInput.trim();
          role = interaction.guild.roles.cache.get(trimmed) ||
                 interaction.guild.roles.cache.find((r) => r.name === trimmed) ||
                 interaction.guild.roles.cache.find((r) => {
                   const cleanA = r.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                   const cleanB = trimmed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                   return cleanA === cleanB;
                 });
        }

        // Si aucun rôle ou grade n'est renseigné (ou rôle introuvable), afficher l'état et l'aide
        if (!role || (!grade && !supprimer)) {
          const links = config.minecraft.roleSync || [];
          const lines = links.length > 0
            ? links.map((l) => `• <@&${l.roleId}> ➔ Grade Minecraft: \`${l.groupName}\``).join("\n")
            : "*Aucune synchronisation configurée pour le moment.*";

          const embed = createSparkyEmbed({
            title: "🔄 Synchronisation Rôles Discord ⟷ Grades Minecraft (LuckPerms)",
            description:
              `Voici les correspondances actuellement configurées sur votre serveur :\n\n${lines}\n\n` +
              `**Comment associer un grade ?**\n` +
              `• Via Discord : \`/setup rolesync role:<rôle> grade:<groupe_luckperms>\`\n` +
              `• Si le rôle a une police spéciale (Unicode), utilisez : \`/setup rolesync nom_ou_id:<nom> grade:<groupe>\`\n` +
              `• Via le Panel Web : Sur **[sparcky.matteoriviere.fr](https://sparcky.matteoriviere.fr)** (onglet **Minecraft & RCON**), tous les rôles du serveur s'affichent sans restriction !`,
            color: COLORS.PRIMARY,
          });
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        // Une liaison fait exécuter des commandes RCON : même exigence que /rcon
        if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: await interaction.t("ERRORS.MINECRAFT_ADMIN_ONLY"), ephemeral: true });
        }

        if (supprimer) {
          config.minecraft.roleSync = config.minecraft.roleSync.filter((s) => s.roleId !== role.id);
          await config.save();

          const embed = createSparkyEmbed({
            title: "🔗 Liaison Rôle ⟷ Grade Supprimée",
            description: `La liaison pour le rôle <@&${role.id}> vers le groupe LuckPerms \`${grade || "existant"}\` a été supprimée.`,
            color: COLORS.WARNING,
          });
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        const existing = config.minecraft.roleSync.find((s) => s.roleId === role.id);
        if (existing) {
          existing.groupName = grade;
        } else {
          config.minecraft.roleSync.push({
            roleId: role.id,
            groupName: grade,
            addCommand: `lp user {player} parent add ${grade}`,
            removeCommand: `lp user {player} parent remove ${grade}`,
          });
        }

        await config.save();

        const embed = createSparkyEmbed({
          title: "🔗 Liaison Rôle Discord ⟷ Grade Minecraft Activée",
          description:
            `Dès qu'un membre reçoit ou perd le rôle <@&${role.id}> sur Discord, son grade \`${grade}\` sera automatiquement synchronisé sur Minecraft via LuckPerms !`,
          color: COLORS.SUCCESS,
          fields: [
            { name: "🎭 Rôle Discord", value: `<@&${role.id}>`, inline: true },
            { name: "⛏️ Groupe LuckPerms", value: `\`${grade}\``, inline: true },
            { name: "⚙️ Commande RCON", value: `\`lp user {player} parent add ${grade}\``, inline: false },
          ],
        });
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }
    } catch (err) {
      logger.error(`Erreur commande /setup: ${err.message}`);
      return interaction.reply({
        content: "❌ Une erreur est survenue lors de la configuration.",
        ephemeral: true,
      });
    }
  },
};
