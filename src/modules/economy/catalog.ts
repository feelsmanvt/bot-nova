export interface Job {
  id: number;
  name: string;
  minLevel: number;
  min: number;
  max: number;
  risky?: boolean;
  particularity: string;
}

export const JOBS: Job[] = [
  { id: 1, name: "Livreur", minLevel: 1, min: 40, max: 70, particularity: "Standard" },
  { id: 2, name: "Éboueur", minLevel: 1, min: 45, max: 75, particularity: "Standard" },
  { id: 3, name: "Plongeur", minLevel: 1, min: 50, max: 80, particularity: "Standard" },
  { id: 4, name: "Jardinier", minLevel: 1, min: 55, max: 85, particularity: "Standard" },
  { id: 5, name: "Caissier", minLevel: 1, min: 60, max: 90, particularity: "Standard" },
  { id: 6, name: "Pêcheur", minLevel: 1, min: 30, max: 130, risky: true, particularity: "Risque élevé" },
  { id: 7, name: "Bûcheron", minLevel: 5, min: 90, max: 150, particularity: "Standard" },
  { id: 8, name: "Agriculteur", minLevel: 5, min: 100, max: 160, particularity: "Standard" },
  { id: 9, name: "Mineur", minLevel: 5, min: 70, max: 280, risky: true, particularity: "Risque élevé" },
  { id: 10, name: "Boulanger", minLevel: 8, min: 120, max: 190, particularity: "Standard" },
  { id: 11, name: "Mécanicien", minLevel: 10, min: 150, max: 230, particularity: "Standard" },
  { id: 12, name: "Chauffeur de taxi", minLevel: 10, min: 140, max: 240, particularity: "Standard" },
  { id: 13, name: "Cuisinier", minLevel: 12, min: 170, max: 260, particularity: "Standard" },
  { id: 14, name: "Électricien", minLevel: 15, min: 200, max: 300, particularity: "Standard" },
  { id: 15, name: "Barman", minLevel: 15, min: 180, max: 320, particularity: "Pourboires" },
  { id: 16, name: "Policier", minLevel: 20, min: 300, max: 450, particularity: "Standard" },
  { id: 17, name: "Infirmier", minLevel: 22, min: 330, max: 480, particularity: "Standard" },
  { id: 18, name: "Pilote", minLevel: 25, min: 450, max: 650, particularity: "Standard" },
  { id: 19, name: "Journaliste", minLevel: 25, min: 400, max: 600, particularity: "Standard" },
  { id: 20, name: "Développeur", minLevel: 30, min: 550, max: 800, particularity: "Standard" },
  { id: 21, name: "Architecte", minLevel: 35, min: 650, max: 900, particularity: "Standard" },
  { id: 22, name: "Médecin", minLevel: 40, min: 900, max: 1300, particularity: "Standard" },
  { id: 23, name: "Avocat", minLevel: 50, min: 1100, max: 1600, particularity: "Standard" },
  { id: 24, name: "Banquier", minLevel: 60, min: 1400, max: 2000, particularity: "Standard" },
  { id: 25, name: "Chef d'entreprise", minLevel: 70, min: 2000, max: 3000, particularity: "Grade maximal" },
];

/** Phrases du +work selon le metier (« Tu as ... ») : une est tiree au hasard. */
export const WORK_LINES: Record<number, string[]> = {
  1: ["livré une pizza encore brûlante à l’autre bout de la ville", "slalomé entre les voitures pour une livraison express"],
  2: ["vidé toutes les poubelles du quartier avant l’aube", "trié une montagne de déchets recyclables"],
  3: ["lavé une pile d’assiettes haute comme toi", "fait briller les casseroles du chef"],
  4: ["taillé les haies d’un manoir", "planté un massif de fleurs au parc municipal"],
  5: ["scanné des centaines d’articles sans une erreur", "tenu la caisse pendant le rush du samedi"],
  6: ["remonté un filet plein de poissons", "passé la nuit en mer à surveiller tes lignes"],
  7: ["abattu et débité trois grands chênes", "empilé un stère de bois parfaitement rangé"],
  8: ["moissonné un champ de blé entier", "nourri les bêtes et réparé la clôture de la ferme"],
  9: ["creusé une nouvelle galerie dans la mine", "remonté un chariot rempli de minerai"],
  10: ["sorti du four des croissants dorés", "pétri la pâte du pain de toute la rue"],
  11: ["réparé un moteur que personne n’arrivait à démarrer", "changé les freins d’une voiture de course"],
  12: ["conduit un client pressé jusqu’à l’aéroport", "enchaîné les courses de nuit en ville"],
  13: ["cuisiné un menu complet pour un banquet", "réussi un plat signature applaudi en salle"],
  14: ["remis le courant dans tout un immeuble", "câblé une maison neuve de A à Z"],
  15: ["servi des cocktails toute la soirée", "animé le bar avec des shakers acrobatiques"],
  16: ["patrouillé dans le quartier et arrêté un voleur", "réglé la circulation après un accident"],
  17: ["soigné les patients de tout un service", "assuré une garde de nuit aux urgences"],
  18: ["posé un avion en douceur malgré le vent", "piloté un vol long-courrier sans encombre"],
  19: ["publié un article qui fait la une", "décroché une interview exclusive"],
  20: ["corrigé un bug que personne ne trouvait", "livré une nouvelle fonctionnalité en production"],
  21: ["dessiné les plans d’un gratte-ciel", "présenté une maquette qui a séduit le client"],
  22: ["sauvé un patient grâce à un diagnostic rapide", "enchaîné les consultations toute la journée"],
  23: ["gagné un procès difficile", "négocié un accord à plusieurs millions"],
  24: ["fait fructifier les comptes de tes clients", "conclu un prêt avec une grande entreprise"],
  25: ["signé un contrat géant pour ton entreprise", "présidé un conseil d’administration décisif"],
};

export interface Food {
  id: string;
  name: string;
  rank: number;
  price: number;
  buff: string;
  percent: number;
  durationMs: number;
  uses?: number;
}

const hour = 60 * 60 * 1000;

export const FOODS: Food[] = [
  { id: "food_pain", name: "Pain", rank: 1, price: 50, buff: "work", percent: 5, durationMs: hour },
  { id: "food_pomme", name: "Pomme", rank: 2, price: 80, buff: "xp", percent: 5, durationMs: hour },
  { id: "food_fromage", name: "Fromage", rank: 3, price: 120, buff: "cooldown", percent: 5, durationMs: hour },
  { id: "food_cookie", name: "Cookie", rank: 4, price: 150, buff: "daily", percent: 10, durationMs: 7 * 24 * hour, uses: 1 },
  { id: "food_steak", name: "Steak", rank: 5, price: 250, buff: "work", percent: 10, durationMs: 2 * hour },
  { id: "food_poisson", name: "Poisson", rank: 6, price: 300, buff: "pet_income", percent: 10, durationMs: 2 * hour },
  { id: "food_carotte", name: "Carotte", rank: 7, price: 350, buff: "xp", percent: 10, durationMs: 2 * hour },
  { id: "food_gateau", name: "Gâteau", rank: 8, price: 500, buff: "tips", percent: 15, durationMs: 3 * hour },
  { id: "food_sushi", name: "Sushi", rank: 9, price: 800, buff: "risk", percent: 15, durationMs: 3 * hour },
  { id: "food_os_geant", name: "Os géant", rank: 10, price: 1200, buff: "pet_income", percent: 15, durationMs: 4 * hour },
  { id: "food_miel_dore", name: "Miel doré", rank: 11, price: 2000, buff: "xp_work", percent: 20, durationMs: 4 * hour },
  { id: "food_festin", name: "Festin du chanceux", rank: 12, price: 5000, buff: "all_gains", percent: 25, durationMs: 6 * hour },
];

export interface PetSpec {
  rank: number;
  name: string;
  price: number;
  baseIncome: number;
  foodId: string;
}

export const PETS: PetSpec[] = [
  { rank: 1, name: "Chien", price: 500, baseIncome: 10, foodId: "food_pain" },
  { rank: 2, name: "Chat", price: 600, baseIncome: 12, foodId: "food_pomme" },
  { rank: 3, name: "Hamster", price: 800, baseIncome: 16, foodId: "food_fromage" },
  { rank: 4, name: "Lapin", price: 1000, baseIncome: 20, foodId: "food_cookie" },
  { rank: 5, name: "Perroquet", price: 2500, baseIncome: 50, foodId: "food_steak" },
  { rank: 6, name: "Tortue", price: 3000, baseIncome: 60, foodId: "food_poisson" },
  { rank: 7, name: "Renard", price: 4000, baseIncome: 80, foodId: "food_carotte" },
  { rank: 8, name: "Loup", price: 10000, baseIncome: 200, foodId: "food_gateau" },
  { rank: 9, name: "Hibou", price: 12000, baseIncome: 240, foodId: "food_sushi" },
  { rank: 10, name: "Serpent", price: 15000, baseIncome: 300, foodId: "food_os_geant" },
  { rank: 11, name: "Dragon", price: 50000, baseIncome: 1000, foodId: "food_miel_dore" },
  { rank: 12, name: "Licorne", price: 100000, baseIncome: 2200, foodId: "food_festin" },
];

export function activeBuff(wallet: { buffType: string | null; buffPercent: number; buffUntil: number }, now = Date.now()): { type: string; percent: number } | null {
  return wallet.buffType && wallet.buffUntil > now ? { type: wallet.buffType, percent: wallet.buffPercent } : null;
}

export function applyBuff(amount: number, buff: { type: string; percent: number } | null, ...types: string[]): number {
  return buff && types.includes(buff.type) ? Math.floor(amount * (1 + buff.percent / 100)) : amount;
}

export function workTipBonus(job: Job, salary: number, buff: { type: string; percent: number } | null, roll: number): number {
  if (job.particularity !== "Pourboires" || roll >= 25) return 0;
  return applyBuff(Math.floor(salary * 0.1), buff, "tips");
}
