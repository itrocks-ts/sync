
const names = [
	'Alex Morgan',
	'Sam Rivera',
	'Camille Laurent',
	'Jo Silva',
	'Robin Park',
	'Nora Benamar',
	'Élias Vasseur',
	'Maëlle Roux',
	'Idriss El Mansouri',
	'Inès de Launay',

	'Milo Ferreira',
	'Salomé Koffi',
	'Akira Mori',
	'Léonie Charpentier',
	'Tiago Almeida',
	'Zélie Moreau',
	'Arun Mehta',
	'Chiara Lombardi',
	'Théo Armand',
	'Aïcha Diallo',

	'Oscar Lindström',
	'Mira Petrović',
	'Abel Desmarais',
	'Leïla Haddad',
	'Emil Sørensen',
	'Yara Nassar',
	'Louis Bellanger',
	'Anouk Wouters',
	'Rafael Mendoza',
	'Nyota Mbaye',

	'Lena Hoffmann',
	'Baptiste Renaud',
	'Mina Okafor',
	'Diego Fuentes',
	'Naoko Tanaka',
	'Clément Perrin',
	'Sana Rahmani',
	'Jasper van Dijk',
	'Violeta Ibáñez',
	'Tarek Saïdi',

	'Frida Nyberg',
	'Ewen Le Goff',
	'Priya Narayanan',
	'Gaspard Marchal',
	'Adèle Pons',
	'Kenji Nakamura',
	'Mélissa Jean-Louis',
	'Pavel Horák',
	'Louise Laborde',
	'Enzo Ricci',

	'Amel Bensaïd',
	'Liam O’Connell',
	'Esra Demir',
	'Basile Cloutier',
	'Anaïs Maurel',
	'Minh Trần',
	'Lucía Valcárcel',
	'Rémi Fontaine',
	'Zuri Kamau',
	'Finn McLeod',

	'Hana Nováková',
	'Marsel Berisha',
	'Noémie Gagnon',
	'Étienne Beaulieu',
	'Yasmin Farouk',
	'Ryo Fujimoto',
	'Astrid Lund',
	'Naël Delaunay',
	'Silvia Caruso',
	'Moussa Sanogo',

	'Nina Marković',
	'Célian Roche',
	'Gaëlle Perrot',
	'Ilya Sokolov',
	'Elena Navarro',
	'Imani Mensah',
	'Pauline Tessier',
	'Simon Bergeron',
	'Soraya Mansouri',
	'Leonor Costa',

	'Nils Ahlberg',
	'Yuna Choi',
	'Alma Søndergaard',
	'Augustin Millet',
	'Rania Hatem',
	'Olek Zieliński',
	'Chantal Cadet',
	'Gaëtan Aubry',
	'Elke Baumann',
	'Isaac Baptiste',

	'Roxane Vidal',
	'Binta Konaté',
	'Ella Beaumont',
	'Mateo Quiroga',
	'Fatima Zahiri',
	'Keira Walsh',
	'Andrei Ionescu',
	'Daria Melnyk',
	'Tess Delcourt',
	'Raphaël Montfort'
]

const originalIds = ['alex', 'sam', 'camille', 'jo', 'robin']

export const people = Object.freeze(Object.fromEntries(names.map((name, index) =>
	[originalIds[index] ?? ('guest-' + (index + 1)), name]
)))

export function demoPerson(id: string | null): string | undefined
{
	if ((id !== null) && Object.hasOwn(people, id)) return people[id]
}
