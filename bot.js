const {
  Client, GatewayIntentBits, REST, Routes,
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder,
  ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  PermissionsBitField,
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const pdfParse = require('pdf-parse');

// ════════════════════════════════════════════════════════════
//  GOOGLE SHEETS CONFIG
// ════════════════════════════════════════════════════════════
const SHEET_ID = '1UmCBpbY9ISpBVKBU74teaIQY6LjktECWhpaMIIO3gww';
const SHEET_NAME = 'Feuille 1'; // nom de l'onglet dans ton sheet
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');

async function getSheetsClient() {
  const auth = new google.auth.GoogleAuth({
    keyFile: CREDENTIALS_PATH,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const authClient = await auth.getClient();
  return google.sheets({ version: 'v4', auth: authClient });
}

// Incrémente le compteur dans le sheet pour le lien donné (colonne B = lien, colonne C = compteur)
async function incrementSheetCounter(lien) {
  try {
    const sheets = await getSheetsClient();
    // Lire toutes les lignes pour trouver celle qui correspond au lien
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: `${SHEET_NAME}!A:D`,
    });
    const rows = res.data.values || [];
    // Chercher la ligne dont la colonne B (index 1) correspond au lien
    const rowIndex = rows.findIndex(row => row[1] && row[1].trim() === lien.trim());
    if (rowIndex === -1) {
      console.warn(`⚠️ Sheets: aucune ligne trouvée pour le lien: ${lien}`);
      return false;
    }
    // La colonne C (index 2) contient le compteur
    const currentVal = parseInt(rows[rowIndex][2]) || 0;
    const newVal = currentVal + 1;
    const cellAddress = `${SHEET_NAME}!C${rowIndex + 1}`; // +1 car les ranges sont 1-indexés
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID,
      range: cellAddress,
      valueInputOption: 'RAW',
      requestBody: { values: [[newVal]] },
    });
    console.log(`✅ Sheets: compteur mis à jour ligne ${rowIndex + 1} → ${newVal}`);
    return true;
  } catch (e) {
    console.error('❌ Erreur Google Sheets:', e.message);
    return false;
  }
}

// ════════════════════════════════════════════════════════════
//  IMPORT PDF (upload Discord)
// ════════════════════════════════════════════════════════════

// Parse le PDF et retourne un tableau d'avis { texte, lien }
async function parsePdfAvis(pdfBuffer) {
  const data = await pdfParse(pdfBuffer);
  const text = data.text;
  const avisListe = [];

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  let currentLien = null;

  for (const line of lines) {
    if (line.startsWith('http')) {
      currentLien = line.trim();
      continue;
    }
    if (currentLien) {
      const match = line.match(/^\d+\.\s+(.+)/);
      if (match) {
        const texte = match[1].trim();
        if (texte.length > 20) {
          avisListe.push({ texte, lien: currentLien });
        }
      }
    }
  }
  return avisListe;
}

// Importer depuis un buffer (appelé depuis Discord)
async function importPdfFromBuffer(buffer) {
  const avisListe = await parsePdfAvis(buffer);
  let total = 0;
  for (const avis of avisListe) {
    const stock = getStock();
    const existe = stock.some(a => a.texte.trim() === avis.texte.trim());
    if (!existe) {
      addAvis(avis);
      total++;
    }
  }
  return { parsed: avisListe.length, added: total };
}

// ════════════════════════════════════════════════════════════
//  CONFIG
// ════════════════════════════════════════════════════════════
const TOKEN = process.env.TOKEN;
const GUILD_ID         = '1491877361791144066';
const ADMIN_IDS = ['939985288166539367', '1476264376578080838'];
const VERIFIED_ROLE_ID = '1492997459373195355';
const PROOF_CHANNEL_ID = '1493313201989877862';
const REWARD_AMOUNT    = 50; // centimes

// ════════════════════════════════════════════════════════════
//  STORAGE (JSON)
// ════════════════════════════════════════════════════════════
const DATA_DIR   = path.join(__dirname, 'data');
const STOCK_PATH = path.join(DATA_DIR, 'stock.json');
const USERS_PATH = path.join(DATA_DIR, 'users.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(STOCK_PATH)) fs.writeFileSync(STOCK_PATH, '[]');
if (!fs.existsSync(USERS_PATH)) fs.writeFileSync(USERS_PATH, '[]');

function readJSON(p)    { try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return []; } }
function writeJSON(p,d) { fs.writeFileSync(p, JSON.stringify(d, null, 2)); }

function getStock()   { return readJSON(STOCK_PATH); }
function saveStock(s) { writeJSON(STOCK_PATH, s); }
function getUsers()   { return readJSON(USERS_PATH); }
function saveUsers(u) { writeJSON(USERS_PATH, u); }

function getUser(userId) {
  const users = getUsers();
  let u = users.find(u => u.id === userId);
  if (!u) { u = { id: userId, balance: 0, avis: [] }; users.push(u); saveUsers(users); }
  return u;
}
function saveUser(userData) {
  const users = getUsers();
  const i = users.findIndex(u => u.id === userData.id);
  if (i >= 0) users[i] = userData; else users.push(userData);
  saveUsers(users);
}
function addAvis({ texte, lien }) {
  const s = getStock();
  const id = s.length > 0 ? Math.max(...s.map(a => a.id)) + 1 : 1;
  s.push({ id, texte, lien, disponible: true });
  saveStock(s);
  return id;
}
function getAvailableAvis() { return getStock().filter(a => a.disponible); }
function markAvisUnavailable(id) {
  const s = getStock(); const a = s.find(a => a.id === id);
  if (a) { a.disponible = false; saveStock(s); }
}
function markAvisAvailable(id) {
  const s = getStock(); const a = s.find(a => a.id === id);
  if (a) { a.disponible = true; saveStock(s); }
}
function deleteAvis(id) {
  const s = getStock();
  const idx = s.findIndex(a => a.id === id);
  if (idx === -1) return false;
  s.splice(idx, 1);
  saveStock(s);
  return true;
}
function assignAvisToUser(userId, avisStock) {
  const u = getUser(userId);
  const today = new Date().toISOString().slice(0, 10);
  u.avis.push({ id: avisStock.id, texte: avisStock.texte, lien: avisStock.lien, status: 'en cours', date: today });
  saveUser(u);
  markAvisUnavailable(avisStock.id);
}
function aDejaFaitAvisAujourdhui(userId) {
  const u = getUser(userId);
  const today = new Date().toISOString().slice(0, 10);
  return u.avis.some(a => a.date === today);
}
function validateAvis(userId, avisId, result) {
  const users = getUsers();
  const u = users.find(u => u.id === userId);
  if (!u) return false;
  const a = u.avis.find(a => a.id === avisId);
  if (!a) return false;
  a.status = result;
  if (result === 'validé') u.balance += REWARD_AMOUNT;
  else markAvisAvailable(avisId);
  saveUsers(users);
  return true;
}
function resetBalance(userId) {
  const users = getUsers();
  const u = users.find(u => u.id === userId);
  if (u) { u.balance = 0; saveUsers(users); }
}
function setBalance(userId, amount) {
  const users = getUsers();
  const u = users.find(u => u.id === userId);
  if (!u) return false;
  u.balance = amount;
  saveUsers(users);
  return true;
}
function annulerAvisEnCours(userId) {
  const users = getUsers();
  const u = users.find(u => u.id === userId);
  if (!u) return false;
  const a = u.avis.find(a => a.status === 'en cours');
  if (!a) return false;
  a.status = 'refusé';
  markAvisAvailable(a.id);
  saveUsers(users);
  return true;
}

// ─── Trouver le ticket d'un user ───────────────────────────
function findTicket(guild, userId) {
  return guild.channels.cache.find(ch => {
    if (ch.type !== 0) return false;
    const perms = ch.permissionOverwrites.cache.get(userId);
    return perms && perms.allow.has(PermissionsBitField.Flags.SendMessages);
  }) || null;
}

// ════════════════════════════════════════════════════════════
//  EMBEDS
// ════════════════════════════════════════════════════════════
const C = { primary: 0x5865F2, success: 0x57F287, danger: 0xED4245, warning: 0xFEE75C, info: 0xEB459E };

function dashboardEmbed(u, du) {
  const bal = (u.balance / 100).toFixed(2);
  return new EmbedBuilder().setColor(C.primary)
    .setAuthor({ name: du.username, iconURL: du.displayAvatarURL() })
    .setTitle('📊 Mon Dashboard Avis')
    .setDescription('Utilise les boutons ci-dessous pour naviguer.')
    .addFields(
      { name: '💰 Balance',  value: `**${bal} €**`,                                          inline: true },
      { name: '✅ Validés',  value: `**${u.avis.filter(a=>a.status==='validé').length}**`,   inline: true },
      { name: '⏳ En cours', value: `**${u.avis.filter(a=>a.status==='en cours').length}**`, inline: true },
      { name: '❌ Refusés',  value: `**${u.avis.filter(a=>a.status==='refusé').length}**`,   inline: true },
      { name: '📋 Total',    value: `**${u.avis.length}**`,                                  inline: true },
    )
    .setFooter({ text: 'Avis Cash Bot • Dashboard' }).setTimestamp();
}

function mesAvisEmbed(u, du) {
  const list = u.avis.slice(-10);
  const desc = list.length === 0 ? '*Aucun avis pour le moment.*'
    : list.map(a => {
        const e = a.status==='validé'?'✅':a.status==='refusé'?'❌':'⏳';
        return `${e} **Avis #${a.id}** — \`${a.status}\``;
      }).join('\n');
  return new EmbedBuilder().setColor(C.info)
    .setAuthor({ name: du.username, iconURL: du.displayAvatarURL() })
    .setTitle('📄 Mes Avis').setDescription(desc)
    .setFooter({ text: 'Avis Cash Bot • Mes Avis' }).setTimestamp();
}

function avisAssignéEmbed(avis) {
  return new EmbedBuilder().setColor(C.success)
    .setTitle('📸 Nouvel Avis Assigné !')
    .setDescription("Poste cet avis puis envoie une **capture d'écran** comme preuve dans ce salon.")
    .addFields(
      { name: '📝 Texte à poster', value: '```' + avis.texte + '```' },
      { name: '🔗 Lien',           value: avis.lien },
    )
    .setFooter({ text: `Avis #${avis.id} • En attente de preuve` }).setTimestamp();
}

function preuveEmbed(du, avis, imageURL) {
  return new EmbedBuilder().setColor(C.warning)
    .setTitle('🖼️ Nouvelle Preuve à Valider')
    .setDescription(`Preuve envoyée par <@${du.id}> pour l'avis **#${avis.id}**`)
    .addFields(
      { name: '📝 Texte', value: avis.texte.slice(0, 200) },
      { name: '🔗 Lien',  value: avis.lien },
    )
    .setImage(imageURL)
    .setFooter({ text: `UserID: ${du.id} • AvisID: ${avis.id}` }).setTimestamp();
}

function adminPanelEmbed() {
  return new EmbedBuilder().setColor(C.danger)
    .setTitle('👑 Panel Administrateur')
    .setDescription('Sélectionne une section via les boutons.')
    .addFields(
      { name: '📦 Stock',        value: 'Avis disponibles / pris',  inline: true },
      { name: '👥 Utilisateurs', value: 'Balances et stats',        inline: true },
      { name: '⏳ En cours',     value: 'Qui a pris quoi',          inline: true },
      { name: '✏️ Modifier',     value: 'Solde ou avis d\'un user', inline: true },
    )
    .setFooter({ text: 'Avis Cash Bot • Admin' }).setTimestamp();
}

function stockEmbed(stock) {
  const dispos = stock.filter(a => a.disponible);
  const pris   = stock.filter(a => !a.disponible);
  let dDesc = dispos.length > 0 ? dispos.map(a=>`✅ **#${a.id}** — ${a.texte.slice(0,50)}`).join('\n') : '*Aucun disponible.*';
  let pDesc = pris.length > 0   ? pris.map(a=>`🔒 **#${a.id}** — ${a.texte.slice(0,50)}`).join('\n')   : '*Aucun en cours.*';
  if (dDesc.length > 1000) dDesc = dDesc.slice(0, 997) + '...';
  if (pDesc.length > 1000) pDesc = pDesc.slice(0, 997) + '...';
  return new EmbedBuilder().setColor(C.primary)
    .setTitle('📦 Stock des Avis')
    .addFields(
      { name: `✅ Disponibles (${dispos.length})`, value: dDesc },
      { name: `🔒 Pris (${pris.length})`,          value: pDesc },
    )
    .setDescription('💡 Utilise **Supprimer un avis** pour retirer un avis du stock par son ID.')
    .setFooter({ text: `Total : ${stock.length} avis` }).setTimestamp();
}

function usersEmbed(users) {
  if (users.length === 0)
    return new EmbedBuilder().setColor(C.info).setTitle('👥 Utilisateurs').setDescription('*Aucun utilisateur.*').setTimestamp();
  const sorted = [...users].sort((a, b) => b.balance - a.balance).slice(0, 15);
  const desc = sorted.map((u, i) => {
    const bal = (u.balance / 100).toFixed(2);
    const v   = u.avis.filter(a => a.status === 'validé').length;
    return `**${i+1}.** <@${u.id}> — 💰 **${bal}€** | ✅ ${v}/${u.avis.length}`;
  }).join('\n');
  return new EmbedBuilder().setColor(C.info)
    .setTitle('👥 Classement Utilisateurs').setDescription(desc)
    .setFooter({ text: `${users.length} utilisateur(s)` }).setTimestamp();
}

function avisEnCoursEmbed(users) {
  const lignes = [];
  for (const u of users)
    for (const a of u.avis.filter(a => a.status === 'en cours'))
      lignes.push(`👤 <@${u.id}> — **Avis #${a.id}** : ${a.texte.slice(0, 50)}...`);
  const desc = lignes.length > 0 ? lignes.join('\n') : '*Aucun avis en cours.*';
  return new EmbedBuilder().setColor(C.warning)
    .setTitle('⏳ Avis en cours').setDescription(desc.slice(0, 4000))
    .setFooter({ text: `${lignes.length} avis en cours` }).setTimestamp();
}

function retraitEmbed(u, du) {
  const bal = (u.balance / 100).toFixed(2);
  return new EmbedBuilder().setColor(C.warning)
    .setTitle('💸 Demande de Retrait')
    .setDescription(`<@${du.id}> souhaite retirer **${bal} €**.`)
    .addFields({ name: 'Balance actuelle', value: `**${bal} €**` })
    .setFooter({ text: 'Avis Cash Bot • Retrait' }).setTimestamp();
}

function retraitTicketEmbed(du, bal) {
  return new EmbedBuilder().setColor(C.warning)
    .setTitle('💸 Demande de Retrait')
    .setDescription(`<@${du.id}> demande à retirer **${bal} €**.\nConfirme le paiement en cliquant sur le bouton.`)
    .setFooter({ text: 'Admin : clique sur Paiement effectué une fois payé' }).setTimestamp();
}

function ok(t)  { return new EmbedBuilder().setColor(C.success).setDescription(`✅ ${t}`); }
function err(t) { return new EmbedBuilder().setColor(C.danger).setDescription(`❌ ${t}`); }

// ════════════════════════════════════════════════════════════
//  BUTTONS
// ════════════════════════════════════════════════════════════
function row(...btns) { return new ActionRowBuilder().addComponents(...btns); }
function btn(id, label, style) { return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); }

const backDash  = () => row(btn('btn_back_dashboard', '⬅️ Retour Dashboard', ButtonStyle.Secondary));
const backAdmin = () => row(btn('admin_back', '⬅️ Retour Panel', ButtonStyle.Secondary));

function dashboardButtons() {
  return row(
    btn('btn_prendre_avis', '📸 Prendre un avis', ButtonStyle.Primary),
    btn('btn_mes_avis',     '📄 Mes avis',        ButtonStyle.Secondary),
    btn('btn_retirer',      '💸 Retirer',          ButtonStyle.Success),
  );
}
function adminPanelButtons() {
  return new ActionRowBuilder().addComponents(
    btn('admin_stock',    '📦 Stock',        ButtonStyle.Primary),
    btn('admin_users',    '👥 Utilisateurs', ButtonStyle.Secondary),
    btn('admin_en_cours', '⏳ En cours',     ButtonStyle.Primary),
    btn('admin_modifier', '✏️ Modifier',     ButtonStyle.Danger),
  );
}
function validationButtons(userId, avisId) {
  return row(
    btn(`approve_${userId}_${avisId}`, '✅ Valider', ButtonStyle.Success),
    btn(`reject_${userId}_${avisId}`,  '❌ Refuser', ButtonStyle.Danger),
  );
}
function retraitButtons(userId) {
  return row(
    btn(`retrait_confirm_${userId}`, '✅ Confirmer le retrait', ButtonStyle.Success),
    btn('btn_back_dashboard',        '❌ Annuler',              ButtonStyle.Danger),
  );
}
function payerButton(userId) {
  return row(btn(`payer_${userId}`, '✅ Paiement effectué', ButtonStyle.Success));
}
function modifierAdminButtons() {
  return row(
    btn('admin_modif_solde',      '💰 Modifier le solde',     ButtonStyle.Primary),
    btn('admin_modif_avis_annul', '🗑️ Annuler avis en cours', ButtonStyle.Danger),
    btn('admin_back',             '⬅️ Retour',                ButtonStyle.Secondary),
  );
}
function stockAdminButtons() {
  return new ActionRowBuilder().addComponents(
    btn('admin_supprimer_avis', '🗑️ Supprimer un avis', ButtonStyle.Danger),
    btn('admin_back',           '⬅️ Retour Panel',       ButtonStyle.Secondary),
  );
}
function verifyButton() {
  return row(btn('btn_get_verified', '✅ Je veux être vérifié', ButtonStyle.Success));
}

function buildAddAvisModal() {
  return new ModalBuilder().setCustomId('modal_addavis').setTitle('Ajouter un avis au stock')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('input_texte').setLabel("Texte de l'avis").setStyle(TextInputStyle.Paragraph).setRequired(true).setPlaceholder('Écris ici le texte que le user devra poster...')
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('input_lien').setLabel('Lien associé').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('https://...')
      ),
    );
}
function ajouterEncoreButton() {
  return row(btn('admin_addavis_encore', '➕ Ajouter un autre avis', ButtonStyle.Primary));
}

// ════════════════════════════════════════════════════════════
//  SLASH COMMANDS
// ════════════════════════════════════════════════════════════
const commands = [
  new SlashCommandBuilder().setName('avis').setDescription('Ouvrir ton dashboard avis'),
  new SlashCommandBuilder().setName('panel').setDescription('Panel administrateur (admin only)'),
  new SlashCommandBuilder().setName('verify').setDescription('Demander la vérification'),
  new SlashCommandBuilder().setName('setupverify').setDescription('Poster le message de vérification ici (admin)'),
  new SlashCommandBuilder().setName('addavis').setDescription('Ajouter des avis au stock (admin)'),
  new SlashCommandBuilder().setName('importpdf').setDescription('Importer les avis depuis un PDF (admin)')
    .addAttachmentOption(opt =>
      opt.setName('fichier').setDescription('Le fichier PDF à importer').setRequired(true)
    ),
];

// ════════════════════════════════════════════════════════════
//  CLIENT
// ════════════════════════════════════════════════════════════
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

// ─── READY ──────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`✅ Connecté : ${client.user.tag}`);
  client.user.setActivity('Gestion des avis 💰', { type: 3 });
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    await rest.put(Routes.applicationGuildCommands(client.user.id, GUILD_ID), {
      body: commands.map(c => c.toJSON()),
    });
    console.log('✅ Slash commands enregistrées.');
  } catch (e) {
    console.error('❌ Erreur commands:', e);
  }
});

// ─── MESSAGE (détection preuves) ────────────────────────────
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  const image = message.attachments.find(a => a.contentType?.startsWith('image/'));
  if (!image) return;

  const userData = getUser(message.author.id);
  const avisEnCours = userData.avis.find(a => a.status === 'en cours');
  if (!avisEnCours) return;

  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return;
  const member = await guild.members.fetch(message.author.id).catch(() => null);
  if (!member?.roles.cache.has(VERIFIED_ROLE_ID)) return;

  const proofChannel = guild.channels.cache.get(PROOF_CHANNEL_ID);
  if (!proofChannel) { console.error('❌ PROOF_CHANNEL_ID introuvable !'); return; }

  const adminMentions = ADMIN_IDS.map(id => `<@${id}>`).join(' ');
  await proofChannel.send({
    content: `🔔 ${adminMentions} — Nouvelle preuve à valider !`,
    embeds: [preuveEmbed(message.author, avisEnCours, image.url)],
    components: [validationButtons(message.author.id, avisEnCours.id)],
  });
  await message.reply('✅ Ta preuve a bien été envoyée ! Un admin va la vérifier.').catch(() => {});
});

// ─── INTERACTIONS ────────────────────────────────────────────
client.on('interactionCreate', async (interaction) => {

  // ══ MODAL SUBMIT ════════════════════════════════════════════
  if (interaction.isModalSubmit()) {

    // Modifier solde
    if (interaction.customId === 'modal_input_solde') {
      if (!ADMIN_IDS.includes(interaction.user.id)) return interaction.reply({ content: '❌', ephemeral: true });
      const targetId = interaction.fields.getTextInputValue('input_user_id').trim();
      const valeur   = interaction.fields.getTextInputValue('input_montant').trim();
      const montant  = Math.round(parseFloat(valeur) * 100);
      if (isNaN(montant)) return interaction.reply({ embeds: [err('Montant invalide.')], ephemeral: true });
      const success = setBalance(targetId, montant);
      if (!success) return interaction.reply({ embeds: [err("Utilisateur introuvable. Vérifie l'ID.")], ephemeral: true });
      return interaction.reply({ embeds: [ok(`Solde de <@${targetId}> mis à jour : **${(montant/100).toFixed(2)} €**`)], ephemeral: true });
    }

    // Annuler avis en cours
    if (interaction.customId === 'modal_input_annul') {
      if (!ADMIN_IDS.includes(interaction.user.id)) return interaction.reply({ content: '❌', ephemeral: true });
      const targetId = interaction.fields.getTextInputValue('input_user_id').trim();
      const success = annulerAvisEnCours(targetId);
      if (!success) return interaction.reply({ embeds: [err("Aucun avis en cours pour cet utilisateur.")], ephemeral: true });
      return interaction.reply({ embeds: [ok(`Avis en cours de <@${targetId}> annulé. L'avis est remis dans le stock.`)], ephemeral: true });
    }

    // Supprimer un avis du stock
    if (interaction.customId === 'modal_supprimer_avis') {
      if (!ADMIN_IDS.includes(interaction.user.id)) return interaction.reply({ content: '❌', ephemeral: true });
      const rawId  = interaction.fields.getTextInputValue('input_avis_id').trim();
      const avisId = parseInt(rawId);
      if (isNaN(avisId)) return interaction.reply({ embeds: [err('ID invalide. Entre un nombre.')], ephemeral: true });
      const success = deleteAvis(avisId);
      if (!success) return interaction.reply({ embeds: [err(`Aucun avis **#${avisId}** trouvé dans le stock.`)], ephemeral: true });
      return interaction.reply({ embeds: [ok(`Avis **#${avisId}** supprimé définitivement du stock.`)], ephemeral: true });
    }

    // Ajouter un avis via modal (chaîne)
    if (interaction.customId === 'modal_addavis') {
      if (!ADMIN_IDS.includes(interaction.user.id)) return interaction.reply({ content: '❌', ephemeral: true });
      const texte = interaction.fields.getTextInputValue('input_texte').trim();
      const lien  = interaction.fields.getTextInputValue('input_lien').trim();
      const id    = addAvis({ texte, lien });
      const total = getStock().length;
      return interaction.reply({
        embeds: [
          new EmbedBuilder().setColor(C.success)
            .setTitle('✅ Avis ajouté !')
            .addFields(
              { name: '🆔 ID',    value: `**#${id}**`,    inline: true },
              { name: '📦 Stock', value: `**${total} avis** au total`, inline: true },
              { name: '📝 Texte', value: texte.slice(0, 200) },
              { name: '🔗 Lien',  value: lien },
            )
            .setFooter({ text: 'Clique sur le bouton pour en ajouter un autre' }),
        ],
        components: [ajouterEncoreButton()],
        ephemeral: true,
      });
    }

    return;
  }

  // ══ SLASH COMMANDS ══════════════════════════════════════════
  if (interaction.isChatInputCommand()) {
    const { commandName, user, member } = interaction;

    // /verify — donne le rôle automatiquement via bouton
    if (commandName === 'verify') {
      if (member.roles.cache.has(VERIFIED_ROLE_ID))
        return interaction.reply({ content: '✅ Tu es déjà vérifié !', ephemeral: true });
      return interaction.reply({
        embeds: [new EmbedBuilder().setColor(C.info).setTitle('🔐 Vérification').setDescription('Clique sur le bouton pour obtenir le rôle vérifié et accéder aux avis.')],
        components: [verifyButton()],
        ephemeral: true,
      });
    }

    // /setupverify — poster le message dans le salon (admin)
    if (commandName === 'setupverify') {
      if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
      await interaction.channel.send({
        embeds: [
          new EmbedBuilder().setColor(C.info)
            .setTitle('🔐 Vérification requise')
            .setDescription("Clique sur le bouton ci-dessous pour être vérifié et accéder au système d'avis rémunérés.")
            .setFooter({ text: 'Avis Cash Bot • Vérification' }),
        ],
        components: [verifyButton()],
      });
      return interaction.reply({ content: '✅ Message de vérification posté.', ephemeral: true });
    }

    // /avis
    if (commandName === 'avis') {
      if (!member.roles.cache.has(VERIFIED_ROLE_ID))
        return interaction.reply({ content: '❌ Tu dois être **vérifié**. Utilise `/verify`.', ephemeral: true });
      const u = getUser(user.id);
      return interaction.reply({ embeds: [dashboardEmbed(u, user)], components: [dashboardButtons()], ephemeral: true });
    }

    // /panel
    if (commandName === 'panel') {
      if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
      return interaction.reply({ embeds: [adminPanelEmbed()], components: [adminPanelButtons()], ephemeral: true });
    }

    // /addavis → ouvre le modal de saisie
    if (commandName === 'addavis') {
      if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
      return interaction.showModal(buildAddAvisModal());
    }

    // /importpdf → importer un PDF uploadé sur Discord
    if (commandName === 'importpdf') {
      if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });

      const attachment = interaction.options.getAttachment('fichier');
      if (!attachment.name.endsWith('.pdf')) {
        return interaction.reply({ content: '❌ Le fichier doit être un `.pdf`.', ephemeral: true });
      }

      await interaction.reply({ content: '⏳ Téléchargement et import du PDF en cours...', ephemeral: true });

      try {
        // Télécharger le PDF depuis Discord
        const response = await fetch(attachment.url);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const { parsed, added } = await importPdfFromBuffer(buffer);
        return interaction.editReply({
          content: `✅ Import terminé !\n📄 **${parsed}** avis détectés dans le PDF\n➕ **${added}** nouveaux avis ajoutés au stock\n⏭️ **${parsed - added}** doublons ignorés`,
        });
      } catch (e) {
        console.error('❌ Erreur import PDF:', e);
        return interaction.editReply({ content: `❌ Erreur lors de l'import : ${e.message}` });
      }
    }

    return;
  }

  // ══ BUTTONS ══════════════════════════════════════════════════
  if (!interaction.isButton()) return;
  const { customId, user, member } = interaction;

  // ── Vérification automatique (donner le rôle)
  if (customId === 'btn_get_verified') {
    const guild = client.guilds.cache.get(GUILD_ID);
    const targetMember = await guild.members.fetch(user.id).catch(() => null);
    if (!targetMember) return interaction.reply({ content: '❌ Erreur.', ephemeral: true });
    if (targetMember.roles.cache.has(VERIFIED_ROLE_ID))
      return interaction.reply({ content: '✅ Tu es déjà vérifié !', ephemeral: true });
    await targetMember.roles.add(VERIFIED_ROLE_ID).catch(e => console.error('Erreur ajout rôle:', e));
    return interaction.reply({ embeds: [ok('Tu es maintenant **vérifié** ! Utilise `/avis` pour commencer.')], ephemeral: true });
  }

  // ── Retour dashboard
  if (customId === 'btn_back_dashboard') {
    const u = getUser(user.id);
    return interaction.update({ embeds: [dashboardEmbed(u, user)], components: [dashboardButtons()] });
  }

  // ── Prendre un avis
  if (customId === 'btn_prendre_avis') {
    if (!member.roles.cache.has(VERIFIED_ROLE_ID))
      return interaction.reply({ content: '❌ Non vérifié.', ephemeral: true });
    const u = getUser(user.id);
    const enCours = u.avis.find(a => a.status === 'en cours');

    if (!enCours && aDejaFaitAvisAujourdhui(user.id)) {
      return interaction.update({
        embeds: [new EmbedBuilder().setColor(C.danger).setTitle('⏰ Limite journalière atteinte')
          .setDescription("Tu as déjà pris un avis aujourd'hui. Reviens **demain** !")
          .setFooter({ text: 'Limite : 1 avis par jour' })],
        components: [backDash()],
      });
    }

    if (enCours) {
      return interaction.update({
        embeds: [new EmbedBuilder().setColor(C.warning).setTitle('⚠️ Avis déjà en cours')
          .setDescription("Tu as déjà un avis en cours ! Envoie ta preuve avant d'en prendre un nouveau.")
          .addFields(
            { name: '📝 Ton avis', value: '```' + enCours.texte + '```' },
            { name: '🔗 Lien',     value: enCours.lien },
          )
          .setFooter({ text: `Avis #${enCours.id}` })],
        components: [backDash()],
      });
    }

    const available = getAvailableAvis();
    if (available.length === 0) {
      return interaction.update({
        embeds: [err('Aucun avis disponible pour le moment. Reviens plus tard !')],
        components: [backDash()],
      });
    }

    const avis = available[0];
    assignAvisToUser(user.id, avis);
    return interaction.update({ embeds: [avisAssignéEmbed(avis)], components: [backDash()] });
  }

  // ── Mes avis
  if (customId === 'btn_mes_avis') {
    const u = getUser(user.id);
    return interaction.update({ embeds: [mesAvisEmbed(u, user)], components: [backDash()] });
  }

  // ── Retirer (dashboard)
  if (customId === 'btn_retirer') {
    const u = getUser(user.id);
    if (u.balance <= 0)
      return interaction.update({ embeds: [err("Tu n'as aucune balance à retirer.")], components: [backDash()] });
    return interaction.update({ embeds: [retraitEmbed(u, user)], components: [retraitButtons(user.id)] });
  }

  // ── Retrait confirmer → ping admin dans le ticket
  if (customId.startsWith('retrait_confirm_')) {
    const targetId = customId.replace('retrait_confirm_', '');
    if (user.id !== targetId) return interaction.reply({ content: '❌ Action non autorisée.', ephemeral: true });

    const u   = getUser(user.id);
    const bal = (u.balance / 100).toFixed(2);
    const guild = client.guilds.cache.get(GUILD_ID);
    const adminMentions = ADMIN_IDS.map(id => `<@${id}>`).join(' ');

    // Chercher le ticket et envoyer la demande dedans
    const ticket = guild ? findTicket(guild, user.id) : null;
    if (ticket) {
      await ticket.send({
        content: adminMentions,
        embeds: [retraitTicketEmbed(user, bal)],
        components: [payerButton(user.id)],
      }).catch(() => {});
    } else {
      // Fallback DM admin
      if (guild) {
        for (const adminId of ADMIN_IDS) {
          const admin = await guild.members.fetch(adminId).catch(() => null);
          if (admin) admin.send(`💸 **Retrait** de <@${user.id}> (${user.username}) : **${bal} €**`).catch(() => {});
        }
      }
    }

    return interaction.update({
      embeds: [ok(`Demande de retrait de **${bal} €** envoyée dans ton ticket ! Un admin va confirmer.`)],
      components: [backDash()],
    });
  }

  // ── Admin : paiement effectué → reset balance + renommer ticket
  if (customId.startsWith('payer_')) {
    if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
    const targetId = customId.replace('payer_', '');
    const u   = getUser(targetId);
    const bal = (u.balance / 100).toFixed(2);

    resetBalance(targetId);

    const guild = client.guilds.cache.get(GUILD_ID);
    if (guild) {
      const targetMember = await guild.members.fetch(targetId).catch(() => null);
      if (targetMember) {
        const ticket = findTicket(guild, targetId);
        if (ticket) {
          const cleanPseudo = targetMember.user.username.toLowerCase().replace(/[^a-z0-9]/g, '');
          await ticket.setName(`${cleanPseudo}-paye`).catch(() => {});
          await ticket.send({
            content: `<@${targetId}>`,
            embeds: [new EmbedBuilder().setColor(C.success)
              .setTitle('✅ Paiement confirmé !')
              .setDescription(`Ton retrait de **${bal} €** a été effectué. Ton solde est remis à zéro.`)
              .setFooter({ text: 'Merci et à bientôt !' })],
          }).catch(() => {});
        }
      }
    }

    return interaction.update({
      embeds: [ok(`Paiement de **${bal} €** confirmé pour <@${targetId}>. Solde remis à zéro.`)],
      components: [],
    });
  }

  // ── Admin : retour panel
  if (customId === 'admin_back') {
    if (!ADMIN_IDS.includes(user.id)) return;
    return interaction.update({ embeds: [adminPanelEmbed()], components: [adminPanelButtons()] });
  }

  // ── Admin : supprimer un avis du stock → ouvrir modal
  if (customId === 'admin_supprimer_avis') {
    if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_supprimer_avis').setTitle('Supprimer un avis du stock')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('input_avis_id').setLabel("ID de l'avis à supprimer").setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('Ex: 5')
        ),
      );
    return interaction.showModal(modal);
  }

  // ── Admin : ajouter un autre avis (bouton après ajout)
  if (customId === 'admin_addavis_encore') {
    if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
    return interaction.showModal(buildAddAvisModal());
  }

  // ── Admin : stock
  if (customId === 'admin_stock') {
    if (!ADMIN_IDS.includes(user.id)) return;
    return interaction.update({ embeds: [stockEmbed(getStock())], components: [stockAdminButtons()] });
  }

  // ── Admin : users
  if (customId === 'admin_users') {
    if (!ADMIN_IDS.includes(user.id)) return;
    return interaction.update({ embeds: [usersEmbed(getUsers())], components: [backAdmin()] });
  }

  // ── Admin : avis en cours
  if (customId === 'admin_en_cours') {
    if (!ADMIN_IDS.includes(user.id)) return;
    return interaction.update({ embeds: [avisEnCoursEmbed(getUsers())], components: [backAdmin()] });
  }

  // ── Admin : menu modifier
  if (customId === 'admin_modifier') {
    if (!ADMIN_IDS.includes(user.id)) return;
    return interaction.update({
      embeds: [new EmbedBuilder().setColor(C.danger).setTitle('✏️ Modifier un utilisateur')
        .setDescription("Choisis une action. Tu devras entrer l'**ID Discord** de l'utilisateur.")],
      components: [modifierAdminButtons()],
    });
  }

  // ── Admin : modifier solde → ouvrir modal
  if (customId === 'admin_modif_solde') {
    if (!ADMIN_IDS.includes(user.id)) return;
    const modal = new ModalBuilder().setCustomId('modal_input_solde').setTitle('Modifier le solde')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('input_user_id').setLabel("ID Discord de l'utilisateur").setStyle(TextInputStyle.Short).setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('input_montant').setLabel('Nouveau solde en € (ex: 1.50)').setStyle(TextInputStyle.Short).setRequired(true)
        ),
      );
    return interaction.showModal(modal);
  }

  // ── Admin : annuler avis en cours → ouvrir modal
  if (customId === 'admin_modif_avis_annul') {
    if (!ADMIN_IDS.includes(user.id)) return;
    const modal = new ModalBuilder().setCustomId('modal_input_annul').setTitle('Annuler avis en cours')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('input_user_id').setLabel("ID Discord de l'utilisateur").setStyle(TextInputStyle.Short).setRequired(true)
        ),
      );
    return interaction.showModal(modal);
  }

  // ── Admin : approve preuve
  if (customId.startsWith('approve_')) {
    if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
    const [, targetUserId, rawId] = customId.split('_');
    const avisId = parseInt(rawId);
    if (!validateAvis(targetUserId, avisId, 'validé'))
      return interaction.update({ embeds: [err('Avis introuvable.')], components: [] });

    // ── Incrémenter le compteur Google Sheets ──────────────
    const allUsers = getUsers();
    const targetUserData = allUsers.find(u => u.id === targetUserId);
    if (targetUserData) {
      const avisData = targetUserData.avis.find(a => a.id === avisId);
      if (avisData?.lien) {
        await incrementSheetCounter(avisData.lien);
      }
    }
    // ───────────────────────────────────────────────────────

    const reward = (REWARD_AMOUNT / 100).toFixed(2);
    const guild  = client.guilds.cache.get(GUILD_ID);

    if (guild) {
      const targetMember = await guild.members.fetch(targetUserId).catch(() => null);
      if (targetMember) {
        const ticket = findTicket(guild, targetUserId);
        if (ticket) {
          const updatedUser = getUser(targetUserId);
          const totalBal = (updatedUser.balance / 100).toFixed(2);
          const cleanPseudo = targetMember.user.username.toLowerCase().replace(/[^a-z0-9]/g, '');

          // Renommer avec le total cumulé
          await ticket.setName(`${cleanPseudo}-${totalBal}eur-non-paye`).catch(() => {});

          // Message dans le ticket
          await ticket.send({
            content: `<@${targetUserId}>`,
            embeds: [new EmbedBuilder().setColor(C.success)
              .setTitle('✅ Avis validé !')
              .setDescription(`**+${reward} €** ont été ajoutés à ton solde !`)
              .addFields(
                { name: '💰 Gain',       value: `**+${reward} €**`,  inline: true },
                { name: '💳 Solde total', value: `**${totalBal} €**`, inline: true },
                { name: '💸 Statut',      value: '❌ Non payé',       inline: true },
              )
              .setFooter({ text: 'Utilise /avis → Retirer pour demander ton paiement' })],
          }).catch(() => {});
        }
      }
    }

    return interaction.update({
      embeds: [ok(`Avis **#${avisId}** validé ! **+${reward} €** ajoutés à <@${targetUserId}>.`)],
      components: [],
    });
  }

  // ── Admin : reject preuve
  if (customId.startsWith('reject_')) {
    if (!ADMIN_IDS.includes(user.id)) return interaction.reply({ content: '❌ Accès refusé.', ephemeral: true });
    const [, targetUserId, rawId] = customId.split('_');
    const avisId = parseInt(rawId);
    if (!validateAvis(targetUserId, avisId, 'refusé'))
      return interaction.update({ embeds: [err('Avis introuvable.')], components: [] });

    // Message dans le ticket
    const guild = client.guilds.cache.get(GUILD_ID);
    if (guild) {
      const ticket = findTicket(guild, targetUserId);
      if (ticket) {
        await ticket.send({
          content: `<@${targetUserId}>`,
          embeds: [new EmbedBuilder().setColor(C.danger)
            .setTitle('❌ Avis refusé')
            .setDescription(`Ton avis **#${avisId}** a été refusé. Tu peux en reprendre un nouveau demain.`)
            .setFooter({ text: 'Utilise /avis pour reprendre' })],
        }).catch(() => {});
      }
    }

    return interaction.update({
      embeds: [err(`Avis **#${avisId}** refusé. L'avis est remis dans le stock.`)],
      components: [],
    });
  }
});

// ════════════════════════════════════════════════════════════
//  LOGIN
// ════════════════════════════════════════════════════════════
client.login(TOKEN);
