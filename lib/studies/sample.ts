import { demoScene, generate, clone, type Scene } from '../scene';
import { routeScene } from '../routing';
import { defaults } from '../estimate';
import { newStudy, scopeFor } from './model';

export function sampleProject(): Scene {
  let scene = demoScene();
  scene.project_id = 'centre-kadiogo';
  scene.name = 'Centre tertiaire Kadiogo';
  const upper = clone(scene.levels[0]);
  upper.level_id = 'R+1';
  upper.elevation_z = 3.4;
  upper.devices = [];
  const names = [
    'Bureau d’études',
    'Salle de formation',
    'Local technique',
    'Circulation',
    'Direction',
    'Archives',
    'Accueil étage',
  ];
  upper.architecture.rooms.forEach((r, i) => {
    r.name = names[i];
    r.polygon.forEach((p) => (p[2] = 3.4));
  });
  upper.architecture.walls.forEach((w) => {
    w.p1[2] = 3.4;
    w.p2[2] = 3.4;
  });
  upper.architecture.doors.forEach((d) => {
    d.position[2] = 3.4;
  });
  upper.cable_trays.forEach((t) => t.points.forEach((p) => (p[2] += 3.4)));
  scene.levels.push(upper);
  for (let i = 0; i < scene.levels.length; i++) {
    scene = generate(scene, i, ['VDI', 'SSI', 'SONO', 'CCTV', 'ECLAIRAGE', 'GTB']);
    scene.levels[i].devices.forEach((d, n) => {
      d.id = 'eq-' + i + '-' + n;
    });
    scene = routeScene(scene, i);
  }
  scene.estimate = {
    ...defaults,
    items: {},
    extras: [
      {
        id: 'ups',
        label: 'Onduleur partagé de la baie',
        qty: 1,
        unit_xof: 225000,
        minutes: 45,
        reference: 'Provision de pré-étude',
        basis: 'allowance',
        source: '',
        price_date: '',
      },
    ],
  };
  return scene;
}
export function sampleStudy(scene: Scene) {
  const s = newStudy(scene, 1, scopeFor(scene, ['VDI', 'SSI', 'SONO']), 'Atelier Novelexia');
  s.answers['brief.usage'] =
    'Bâtiment tertiaire à Ouagadougou, avec bureaux, salles de réunion et locaux techniques répartis sur deux niveaux.';
  s.records = {
    tasks: [
      ['Relevé et coordination', 'Commun', '1', '1', '', 'Bureau d’études'],
      ['Pose et raccordement', 'VDI', '2', '3', 'Relevé', 'Intégrateur CFA'],
      ['Recette du réseau', 'VDI', '5', '1', 'Pose', 'Bureau d’études'],
    ],
    links: [
      ['SONO', 'Lecteur audio', 'Amplificateur', 'Signal audio · exemple de conception', 'Proposée'],
      ['SONO', 'Amplificateur', 'Haut-parleur plafond', 'Diffusion · zone Accueil', 'Proposée'],
      ['VDI', 'Baie de brassage', 'Commutateur réseau', 'Brassage cuivre', 'Proposée'],
      ['VDI', 'Commutateur réseau', 'Point d’accès Wi-Fi', 'Ethernet · PoE à confirmer', 'Proposée'],
      ['SSI', 'Détecteur optique', 'Centrale incendie', 'Signal de détection', 'Proposée'],
      ['SSI', 'Centrale incendie', 'Diffuseur sonore / flash', 'Commande d’alarme à valider', 'Proposée'],
    ],
    zones: [['Accueil', 'Accueil · RDC', 'Accueil', 'À affecter', '', 'Intelligibilité à mesurer sur site']],
  };
  return s;
}
