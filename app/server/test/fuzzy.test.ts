import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeness, closest, NONE, nameWords } from '../../shared/fuzzy.ts';

test('a name and a query become words the same way: apostrophes and periods are taken out, accents and case go, any other mark separates words', () => {
	assert.deepEqual(nameWords("Lim-Dûl's Vault"), ['lim', 'duls', 'vault']);
	assert.deepEqual(nameWords('Richard Garfield, Ph.D.'), ['richard', 'garfield', 'phd']);
	assert.deepEqual(nameWords('C.A.M.P.'), ['camp'], 'every period, not only the first');
	assert.deepEqual(nameWords('Fíli and Kíli, Joyous'), ['fili', 'and', 'kili', 'joyous'], 'every accent');
	assert.deepEqual(nameWords('Fell the Profane // Fell Mire'), ['fell', 'the', 'profane', 'fell', 'mire']);
	assert.deepEqual(nameWords('TL;DR'), ['tl', 'dr']);
	assert.deepEqual(nameWords('+2 Mace'), ['2', 'mace']);
	assert.deepEqual(nameWords('--'), []);
	assert.deepEqual(nameWords('ＦＩＲＥ'), ['fire'], 'letters typed full width, as a Japanese keyboard can');
	assert.deepEqual(nameWords('Æther Vial'), ['æther', 'vial'], 'a letter of any script is a letter');
	// Every apostrophe a keyboard types counts as the straight one.
	for (const mark of ["'", '‘', '’', 'ʼ', '`', '´']) {
		assert.deepEqual(nameWords(`Urza${mark}s Saga`), ['urzas', 'saga'], mark);
	}
});

test('closeness is typos × 4 plus the kind: the whole name word for word, its first words, words in any order, inside a word', () => {
	const bolt = nameWords('Lightning Bolt');
	const at = (query: string, name: string[], level: number) => closeness(nameWords(query), name, level);
	assert.equal(at('lightning bolt', bolt, 0), 0);
	assert.equal(at('lightning', bolt, 0), 1);
	assert.equal(at('lightning bo', bolt, 0), 1, 'the last word only begun');
	assert.equal(
		at('lightn', bolt, 0),
		1,
		'the last word typed only begun, the name longer than what is typed',
	);
	assert.equal(at('light bolt', bolt, 0), 2, 'a word only begun that is not the last');
	assert.equal(at('bolt lightning', bolt, 0), 2);
	assert.equal(at('bolt', nameWords('Thunderbolt'), 0), 3);
	assert.equal(at('fell the profane // fell', nameWords('Fell the Profane'), 0), 2, 'two typed words on one');
	// The last word typed twice, as a phone keyboard can: past the name, so not its first words. (Read as kind 1,
	// The Hive would come before Hive of the Eye Tyrant, which holds the same words.)
	assert.equal(at('the hive hive', nameWords('The Hive'), 0), 2);
	// "bri" begins "briarbridge", though it comes again inside it.
	assert.equal(at('bri', nameWords('Briarbridge Patrol'), 0), 1);
	// "it" is inside "rites" but begins "itlimoc": the start of a word, kind 2, not inside.
	assert.equal(at('it', nameWords('Growing Rites of Itlimoc'), 0), 2);
	// "yclo", Cyclonic Rift with its first letter left out, is inside "cyclopean" from its second letter: inside.
	assert.equal(at('yclo', nameWords('Cyclopean Tomb'), 0), 3);
	// A typo keeps the kind, read word for word.
	assert.equal(at('lightnig bolt', bolt, 1), 4);
	assert.equal(at('ligthning bolt', nameWords('Emeritus of Conflict // Lightning Bolt'), 1), 6);
	// One typo at best (tear, and tearr for tear), but two word for word (tear for wear, tearr for tear):
	// the reading word for word needs more typos, so this is not the whole name.
	assert.equal(at('tear tearr', nameWords('Wear // Tear'), 1), 6);
});

test('a typo is a letter left out, added or replaced, or two neighbours swapped', () => {
	assert.equal(closeness(['brwn'], ['brawn'], 1), 4, 'left out');
	assert.equal(closeness(['boltt'], ['bolt'], 1), 4, 'added');
	assert.equal(closeness(['bolf'], ['bolt'], 1), 4, 'replaced');
	assert.equal(closeness(['rnig'], ['ring'], 1), 4, 'swapped');
	assert.equal(
		closeness(nameWords('cyclonic irft'), nameWords('Cyclonic Rift'), 1),
		4,
		'the first two letters swapped',
	);
	assert.equal(closeness(['onfalgrate'], ['conflagrate'], 1), 8, 'the first letter left out, and a swap');
	// "mechha", on the way to Mechan Navigator: the last two letters wrong, two typos.
	assert.equal(closeness(['mechha'], ['mechan'], 1), 8);
	// Two letters wrong in a four-letter word are two typos, more than it holds, whatever they are.
	assert.equal(closeness(['rrep'], ['reap'], 1), NONE);
	assert.equal(closeness(['viug'], ['vitu'], 1), NONE);
	assert.equal(closeness(nameWords('breathe your lszt'), nameWords('Breathe Your Last'), 1), NONE);
});

test('level 0 forgives no typo, level 1 typos in whole words, level 2 also one at the start of the last word typed', () => {
	const bolas = nameWords('Nicol Bolas');
	assert.equal(closeness(['bolf'], ['bolt'], 0), NONE);
	// "bolt" is one typo from the start of "bolas", two from the whole word.
	assert.equal(closeness(nameWords('nicol bolt'), bolas, 1), NONE);
	assert.equal(closeness(nameWords('nicol bolt'), bolas, 2), 5);
	assert.equal(closeness(nameWords('bolt nicol'), bolas, 2), NONE, 'not the last word typed');
});

test('a typed word holds no typo up to three letters, one at four and five, two from six and never more', () => {
	assert.equal(closeness(['fgo'], ['fog'], 1), NONE, 'three letters, one typo');
	assert.equal(closeness(['snaq'], ['snag'], 1), 4, 'four letters, one typo');
	assert.equal(closeness(['dargn'], ['dragon'], 1), NONE, 'five letters, two typos');
	assert.equal(closeness(['dargno'], ['dragon'], 1), 8, 'six letters, two typos');
	assert.equal(closeness(['tarmagoyff'], ['tarmogoyf'], 1), 8, 'ten letters, two typos');
	assert.equal(closeness(['tramagoyff'], ['tarmogoyf'], 1), NONE, 'ten letters, three typos');
	assert.equal(
		closeness(['hhex'], ['hex'], 1),
		4,
		'four letters typed, one typo, though the word meant has three',
	);
	// Two typos that change a whole word's length by two, at the six letters from which two are allowed and
	// past them.
	assert.equal(
		closeness(nameWords('colssl might'), nameWords('Colossal Might'), 1),
		8,
		'six letters typed, two left out',
	);
	assert.equal(
		closeness(nameWords('devout mmonkk'), nameWords('Devout Monk'), 1),
		8,
		'six letters typed, two typed twice',
	);
	assert.equal(
		closeness(nameWords('fegling djinn'), nameWords('Fledgling Djinn'), 1),
		8,
		'seven letters, two left out',
	);
	assert.equal(
		closeness(nameWords('jjunglee lion'), nameWords('Jungle Lion'), 1),
		8,
		'eight letters, two typed twice',
	);
});

test('letters run together inside the name count as one typo, when the typed words need more than one', () => {
	assert.equal(closeness(['lightningbolt'], nameWords('Lightning Bolt'), 1), 7);
	assert.equal(closeness(['limdul'], nameWords("Lim-Dûl's Vault"), 1), 7, 'a hyphen left out');
	assert.equal(closeness(['lightningbolt'], nameWords('Lightning Bolt'), 0), NONE);
	assert.equal(
		closeness(['mindsculptor'], nameWords('Jace, the Mind Sculptor'), 1),
		7,
		'inside, not at the start',
	);
	// "birdsof" is two typos from "birds"; run together it is one.
	assert.equal(closeness(['birdsof', 'paradise'], nameWords('Birds of Paradise'), 1), 7);
	// One typo is enough ("gbolt" for "bolt"), so the words are read, not the letters: kind 2, as the first
	// word is only begun.
	assert.equal(closeness(nameWords('lightnin gbolt'), nameWords('Lightning Bolt'), 1), 6);
});

const read = (name: string, match: (words: string[]) => number) => match(nameWords(name));

test('only the names needing the fewest typos are shown, each with its closeness', () => {
	const names = ['Mulldrifter', 'Hulldrifter', 'Form of the Mulldrifter'];
	assert.deepEqual(
		closest('mulldriftr', names, read),
		[
			['Mulldrifter', 4],
			['Form of the Mulldrifter', 6],
		],
		'Hulldrifter needs two',
	);
	assert.deepEqual(closest('hulldrifter', names, read), [['Hulldrifter', 0]], 'typed right');
	assert.deepEqual(closest('--', names, read), [], 'no words');
});

test('a typo in a word only begun is tried only when no name matches with typos in whole words', () => {
	// "bolf" is a typo from "bolt" and from "bols", the start of "bolshack".
	assert.deepEqual(closest('bolf', ['Bolt Bend', 'Bolshack Dragon'], read), [['Bolt Bend', 5]]);
	assert.deepEqual(closest('conutersp', ['Counterspell'], read), [['Counterspell', 5]]);
	assert.deepEqual(closest('counersp', ['Counterspell'], read), [['Counterspell', 5]], 'a letter left out');
	assert.deepEqual(
		closest('dauthi mrau', ['Dauthi Marauder'], read),
		[['Dauthi Marauder', 5]],
		'a letter left out, the start as long as it may be',
	);
	// "brrai" is "brai", the start of "braids", with a letter typed twice: a start shorter than what was typed.
	assert.deepEqual(
		closest('brrai', ['Braids, Arisen Nightmare'], read),
		[['Braids, Arisen Nightmare', 5]],
		'a letter typed twice',
	);
	// "sstraangleh" is "strangleh", the start of "stranglehold", with two letters typed twice: a start two
	// letters shorter than what was typed.
	assert.deepEqual(
		closest('sstraangleh', ['Stranglehold'], read),
		[['Stranglehold', 9]],
		'two letters typed twice',
	);
	// "ornito" is one typo from "ornitho", two from "orio": each name's typos are its own, whatever name was read
	// before it (as a library holding Ornithopter, then Orion, reads them).
	assert.deepEqual(closest('ornito', ['Ornithopter', 'Orion'], read), [['Ornithopter', 5]]);
	// "thghtsei" is "thoughtsei" with two letters left out: a start two letters longer than what was typed.
	assert.deepEqual(
		closest('thghtsei', ['Thoughtseize'], read),
		[['Thoughtseize', 9]],
		'two letters left out',
	);
});
