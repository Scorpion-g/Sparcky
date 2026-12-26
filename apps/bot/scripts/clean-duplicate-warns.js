/**
 * Supprime les fiches d'avertissement créées en double par l'ancien /warn.
 *
 *   node scripts/clean-duplicate-warns.js                        simulation, ne modifie rien
 *   node scripts/clean-duplicate-warns.js --appliquer            sauvegarde puis supprime
 *   node scripts/clean-duplicate-warns.js --restaurer <nom>      remet les fiches d'une sauvegarde
 *
 * La fiche conservée est la plus ancienne de chaque membre : c'est elle que le bot et le panel
 * mettent à jour. Un doublon n'est supprimé que s'il porte la signature du bug (ni motif, ni
 * annulation). Tout autre cas est signalé et laissé intact.
 */
const BACKUP_PREFIX = "warns_sauvegarde_";

const hasReasons = (doc) => Array.isArray(doc.raison) && doc.raison.length > 0;
const isBugDuplicate = (doc) => !hasReasons(doc) && !doc.unwarn;

async function findDuplicates(db) {
  const docs = await db.collection("warns").find().sort({ _id: 1 }).toArray();
  const members = new Map();
  for (const doc of docs) {
    const key = `${doc.guildId}:${doc.userId}`;
    members.set(key, [...(members.get(key) || []), doc]);
  }

  const toClean = [];
  const ambiguous = [];
  for (const [kept, ...extras] of members.values()) {
    if (extras.length === 0) continue;
    const isSafe = hasReasons(kept) && extras.every(isBugDuplicate);
    (isSafe ? toClean : ambiguous).push({ kept, extras });
  }
  return { total: docs.length, toClean, ambiguous };
}

/** Sauvegarde les doublons dans une collection à part, puis les supprime. */
async function removeDuplicates(db, toClean) {
  const extras = toClean.flatMap((group) => group.extras);
  if (extras.length === 0) return { deleted: 0, backup: null };

  const backup = BACKUP_PREFIX + new Date().toISOString().replace(/\D/g, "");
  await db.collection(backup).insertMany(extras);

  // Les conditions sont revérifiées : une fiche modifiée depuis l'analyse est épargnée
  const { deletedCount } = await db.collection("warns").deleteMany({
    _id: { $in: extras.map((doc) => doc._id) },
    "raison.0": { $exists: false },
    unwarn: { $in: [0, null] },
  });
  return { deleted: deletedCount, backup };
}

/** Remet les fiches d'une sauvegarde ; celles qui existent encore sont laissées telles quelles. */
async function restoreBackup(db, backup) {
  const docs = await db.collection(backup).find().toArray();
  let restored = 0;
  for (const { _id, ...doc } of docs) {
    const res = await db.collection("warns").updateOne({ _id }, { $setOnInsert: doc }, { upsert: true });
    restored += res.upsertedCount;
  }
  return { found: docs.length, restored };
}

function printGroup({ kept, extras }) {
  console.log(`\nServeur ${kept.guildId}, membre ${kept.userId}`);
  for (const doc of [kept, ...extras]) {
    const label = doc === kept ? "plus ancienne" : "doublon      ";
    console.log(
      `  ${label}  ${doc._id}  warns: ${doc.warn ?? 0}, annulés: ${doc.unwarn ?? 0}, motifs: ${doc.raison?.length ?? 0}`,
    );
  }
}

async function main(args) {
  const [mode, backupName] = args;
  const isValid =
    args.length === 0 ||
    (args.length === 1 && mode === "--appliquer") ||
    (args.length === 2 && mode === "--restaurer" && backupName.startsWith(BACKUP_PREFIX));
  if (!isValid) {
    throw new Error(`Usage : clean-duplicate-warns.js [--appliquer | --restaurer ${BACKUP_PREFIX}…]`);
  }

  require("dotenv").config();
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI n'est pas défini.");
  // Pas les modèles du projet : les charger créerait collections et index, même en simulation
  const mongoose = require("mongoose");
  await mongoose.connect(process.env.MONGODB_URI);

  try {
    const { db } = mongoose.connection;
    console.log(`Base : ${db.databaseName}`);

    if (mode === "--restaurer") {
      const { found, restored } = await restoreBackup(db, backupName);
      if (!found) throw new Error(`Sauvegarde introuvable ou vide : ${backupName}`);
      console.log(`${restored} fiche(s) restaurée(s) sur ${found}.`);
      return;
    }

    const { total, toClean, ambiguous } = await findDuplicates(db);
    const count = toClean.reduce((sum, group) => sum + group.extras.length, 0);

    if (toClean.length) console.log("\n=== Doublons à supprimer ===");
    toClean.forEach(printGroup);
    if (ambiguous.length) console.log("\n=== Cas ambigus, laissés intacts : à vérifier à la main ===");
    ambiguous.forEach(printGroup);

    console.log(
      `\n${total} fiche(s) au total, ${count} doublon(s) à supprimer pour ${toClean.length} membre(s), ` +
        `${ambiguous.length} membre(s) à vérifier à la main.`,
    );

    if (mode !== "--appliquer") {
      console.log("SIMULATION : rien n'a été modifié. Ajoutez --appliquer pour supprimer les doublons.");
      return;
    }
    const { deleted, backup } = await removeDuplicates(db, toClean);
    console.log(`${deleted} doublon(s) supprimé(s).`);
    if (backup) console.log(`Pour annuler : node scripts/clean-duplicate-warns.js --restaurer ${backup}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`Erreur : ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { findDuplicates, removeDuplicates, restoreBackup };
