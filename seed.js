// Programmes chargés au tout premier lancement. Aucune performance n'est créée :
// l'historique démarre vide.
// Format : [nom de l'exercice, séries, "répétitions min-max"]

export const SEED_PROGRAMS = [
  {
    name: 'PUSH',
    color: '#FF7A45',
    exercises: [
      ['Écarté poulie vis-à-vis (haut de pecs)', 2, '15-20'],
      ['Développé incliné barre libre', 3, '8-12'],
      ['Chest press assis', 3, '10-15'],
      ['Élévation latérale poulie', 3, '10-15'],
      ['Élévation latérale haltères', 3, '10-15'],
      ['Extension triceps au-dessus de la tête', 3, '12-15'],
      ['Pushdown unilatéral', 3, '12-15'],
    ],
  },
  {
    name: 'PULL',
    color: '#4DA8FF',
    exercises: [
      ['Arrière d’épaule à la poulie (sangle de cheville)', 4, '15-20'],
      ['Pull-over unilatéral', 2, '15-20'],
      ['Tirage vertical prise neutre', 3, '8-12'],
      ['Tirage horizontal machine Hammer', 3, '10-15'],
      ['Rowing T-bar pronation, coudes ouverts', 5, '12-15'],
      ['Curl barre EZ dos à la poulie', 3, '8-12'],
      ['Curl marteau', 3, '10-15'],
    ],
  },
  {
    name: 'LEG DAY',
    color: '#B98CFF',
    exercises: [
      ['Adducteurs', 5, '12-15'],
      ['Leg extension unilatérale', 2, '12-15'],
      ['Hack squat', 3, '8-12'],
      ['Leg press unilatérale', 3, '10-15'],
      ['Leg curl assis', 3, '12-15'],
      ['RDL', 3, '10-15'],
      ['Mollets debout', 3, '15-20'],
      ['Mollets assis', 3, '10-15'],
    ],
  },
];

export const PROGRAM_COLORS = ['#FF7A45', '#4DA8FF', '#B98CFF', '#3DDC84', '#FFC53D', '#FF5FA2'];
