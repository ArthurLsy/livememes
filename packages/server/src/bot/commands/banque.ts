import {
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  time,
  userMention,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { config } from '../../config.ts';
import * as library from '../../library/catalog.ts';
import { addAdmin, canModerateLibrary, listAdmins, removeAdmin } from '../../store/admins.ts';

/**
 * Moderation de la banque de memes (#47) : l'owner du serveur nomme des
 * admins, qui peuvent retirer des videos et des sons (les doublons surtout).
 */

/** Les deux banques, et le prefixe qui les distingue dans la valeur d'autocompletion. */
const BANKS = [
  { prefix: 'video', label: 'Video', spec: library.VIDEOS },
  { prefix: 'son', label: 'Son', spec: library.SOUNDS },
] as const;

export const data = new SlashCommandBuilder()
  .setName('banque')
  .setDescription('Moderation de la banque de memes')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('supprimer')
      .setDescription('Retire une video ou un son de la banque (admins)')
      .addStringOption((option) =>
        option
          .setName('meme')
          .setDescription('Titre ou id de la video / du son a retirer')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('admin-ajouter')
      .setDescription('Nomme un admin de la banque (owner du serveur)')
      .addUserOption((option) => option.setName('membre').setDescription('Le futur admin').setRequired(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('admin-retirer')
      .setDescription('Retire un admin de la banque (owner du serveur)')
      .addUserOption((option) => option.setName('membre').setDescription("L'admin a retirer").setRequired(true)),
  )
  .addSubcommand((sub) => sub.setName('admins').setDescription('Liste les admins de la banque'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inGuild()) {
    await reply(interaction, 'Cette commande ne marche que sur un serveur.');
    return;
  }
  switch (interaction.options.getSubcommand()) {
    case 'supprimer':
      return remove(interaction);
    case 'admin-ajouter':
      return promote(interaction);
    case 'admin-retirer':
      return demote(interaction);
    case 'admins':
      return admins(interaction);
  }
}

function reply(interaction: ChatInputCommandInteraction, content: string): Promise<unknown> {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

function ownerIdOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction): string | null {
  return interaction.guild?.ownerId ?? null;
}

function isModerator(interaction: ChatInputCommandInteraction | AutocompleteInteraction): boolean {
  return interaction.guildId !== null && canModerateLibrary(interaction.guildId, ownerIdOf(interaction), interaction.user.id);
}

/* -------------------------------------------------------------------------- */
/* Suppression                                                                */
/* -------------------------------------------------------------------------- */

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  // Pas de liste pour qui ne peut rien supprimer : la commande refuserait de toute facon.
  if (!isModerator(interaction)) {
    await interaction.respond([]);
    return;
  }

  const query = normalize(interaction.options.getFocused());
  const choices: { name: string; value: string; title: string }[] = [];
  for (const bank of BANKS) {
    const entries = library.list(config.library.dir, bank.spec);
    // Les titres presents plusieurs fois sont signales : c'est la raison d'etre de la commande.
    const counts = new Map<string, number>();
    for (const entry of entries) counts.set(normalize(entry.title), (counts.get(normalize(entry.title)) ?? 0) + 1);

    for (const entry of entries) {
      const haystack = normalize(`${entry.title} ${entry.id} ${entry.tags.join(' ')}`);
      if (query && !haystack.includes(query)) continue;
      const duplicate = (counts.get(normalize(entry.title)) ?? 0) > 1 ? ' - doublon' : '';
      const suffix = ` (${entry.id})${duplicate}`;
      const head = `${bank.label} : `;
      const title = entry.title.slice(0, 100 - head.length - suffix.length);
      choices.push({ name: `${head}${title}${suffix}`, value: `${bank.prefix}:${entry.id}`, title: entry.title });
    }
  }

  // Tries par titre : les doublons se retrouvent cote a cote.
  choices.sort((a, b) => normalize(a.title).localeCompare(normalize(b.title)));
  await interaction.respond(choices.slice(0, 25).map(({ name, value }) => ({ name, value })));
}

/** "video:chat-surpris" -> banque et id. Sans prefixe (saisie a la main), on cherche dans les deux banques. */
function resolveTarget(raw: string): { bank: (typeof BANKS)[number]; id: string } | null {
  const value = raw.trim();
  const separator = value.indexOf(':');
  if (separator > 0) {
    const bank = BANKS.find((candidate) => candidate.prefix === value.slice(0, separator));
    const id = value.slice(separator + 1);
    if (bank && library.find(config.library.dir, id, bank.spec)) return { bank, id };
  }
  for (const bank of BANKS) {
    if (library.find(config.library.dir, value, bank.spec)) return { bank, id: value };
  }
  return null;
}

async function remove(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!isModerator(interaction)) {
    await reply(interaction, "Seuls les admins de la banque peuvent supprimer. L'owner du serveur les nomme avec `/banque admin-ajouter`.");
    return;
  }

  const target = resolveTarget(interaction.options.getString('meme', true));
  if (!target) {
    await reply(interaction, 'Introuvable dans la banque. Choisis une entree dans la liste proposee.');
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const removed = await library.remove(config.library.dir, target.id, target.bank.spec);
    if (!removed) {
      await interaction.editReply('Deja retire de la banque.');
      return;
    }
    console.log(
      `[banque] ${interaction.user.username} (${interaction.user.id}) a retire ${target.bank.prefix} "${removed.title}" (${removed.id})`,
    );
    await interaction.editReply(`${target.bank.label} **${removed.title}** retire(e) de la banque.`);
  } catch (error) {
    console.error('[banque] suppression impossible', error);
    await interaction.editReply("La banque n'a pas pu etre mise a jour. Reessaie plus tard.");
  }
}

/* -------------------------------------------------------------------------- */
/* Admins                                                                     */
/* -------------------------------------------------------------------------- */

async function ownerOnly(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (ownerIdOf(interaction) === interaction.user.id) return true;
  await reply(interaction, "Seul l'owner du serveur peut nommer ou retirer les admins de la banque.");
  return false;
}

async function promote(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!(await ownerOnly(interaction))) return;
  const user = interaction.options.getUser('membre', true);

  if (user.bot) {
    await reply(interaction, 'Un bot ne peut pas etre admin de la banque.');
    return;
  }
  if (user.id === interaction.user.id) {
    await reply(interaction, "Tu es l'owner du serveur : tu es deja admin d'office.");
    return;
  }

  const added = addAdmin(interaction.guildId!, user.id, interaction.user.id);
  await reply(
    interaction,
    added
      ? `${userMention(user.id)} est maintenant admin de la banque et peut supprimer avec \`/banque supprimer\`.`
      : `${userMention(user.id)} etait deja admin de la banque.`,
  );
}

async function demote(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!(await ownerOnly(interaction))) return;
  const user = interaction.options.getUser('membre', true);
  const removed = removeAdmin(interaction.guildId!, user.id);
  await reply(
    interaction,
    removed
      ? `${userMention(user.id)} n'est plus admin de la banque.`
      : `${userMention(user.id)} n'etait pas admin de la banque.`,
  );
}

async function admins(interaction: ChatInputCommandInteraction): Promise<void> {
  const owner = ownerIdOf(interaction);
  const lines = listAdmins(interaction.guildId!).map(
    (admin) => `- ${userMention(admin.userId)} — nomme ${time(Math.floor(admin.addedAt / 1000), 'R')}`,
  );
  await reply(
    interaction,
    [
      '**Admins de la banque**',
      owner ? `- ${userMention(owner)} — owner du serveur, admin d'office` : null,
      ...lines,
      lines.length === 0 ? "Aucun admin nomme. L'owner peut en ajouter avec `/banque admin-ajouter`." : null,
    ]
      .filter((line) => line !== null)
      .join('\n'),
  );
}
