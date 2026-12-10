export const initialTeams = [
  { id: 'red', name: 'Red team', color: '#d94f68', members: ['Nizaam', 'Nishtha', 'Muhammed Hoosen', 'Aamirah'] },
  { id: 'blue', name: 'Blue team', color: '#4d78ce', members: ['Nazie', 'Eesa B', 'Fatima', 'Dhannyah'] },
  { id: 'green', name: 'Green team', color: '#218a6c', members: ['Naseelah', 'Mo Saley', 'Bibi Ayesha', 'Hasan'] },
  { id: 'yellow', name: 'Yellow team', color: '#b77b10', members: ['Tasneem', 'Irfaan.C', 'Duncs', 'Ahmed'] }
];

// These choices were transcribed from the supplied recording. Unclear answers stay null.
export const initialQuestions = [
  { id: 'q01', prompt: 'Would Bibi rather…', a: 'Have a perfect memory', b: 'Forget anything she wants at will', answer: null, note: 'Her choice was unclear in the transcript.' },
  { id: 'q02', prompt: 'Would Bibi rather always feel…', a: 'Understood', b: 'Appreciated', answer: 'a' },
  { id: 'q03', prompt: 'Would Bibi rather be recognised for her…', a: 'Intelligence', b: 'Kindness', answer: 'b' },
  { id: 'q04', prompt: 'Would Bibi rather know…', a: 'When she is going to die', b: 'How she is going to die', answer: 'a' },
  { id: 'q05', prompt: 'Would Bibi rather time travel to…', a: 'The past', b: 'The future', answer: 'a', note: 'Her final answer was the past, after the question was clarified.' },
  { id: 'q06', prompt: 'Would Bibi rather give up…', a: 'Social media forever', b: 'Movies and TV forever', answer: 'b' },
  { id: 'q07', prompt: 'Would Bibi rather…', a: 'Always tell the truth', b: 'Always know when someone is lying', answer: 'b' },
  { id: 'q08', prompt: 'Would Bibi rather…', a: 'Never celebrate her birthday again', b: 'Throw a big birthday party every year', answer: 'b' },
  { id: 'q09', prompt: 'Would Bibi rather have…', a: 'More time', b: 'More energy', answer: 'b' },
  { id: 'q10', prompt: 'Would Bibi rather control…', a: 'The weather', b: 'The traffic', answer: null, note: 'The recording transcript did not include a clear choice.' },
  { id: 'q11', prompt: 'Would Bibi rather be…', a: 'Loved for everything she is not', b: 'Liked for everything she is', answer: 'b' },
  { id: 'q12', prompt: 'Would Bibi rather have unlimited…', a: 'Knowledge', b: 'Creativity', answer: null, note: 'The transcription of her answer was unclear. Please confirm it.' },
  { id: 'q13', prompt: 'Would Bibi rather…', a: 'Never be able to show emotions', b: 'Never be able to hide emotions', answer: null, note: 'Her answer and the follow-up were transcribed inconsistently.' },
  { id: 'q14', prompt: 'Would Bibi rather fight…', a: '100 duck-sized elephants', b: 'One elephant-sized duck', answer: 'b', note: 'The elephant-sized duck answer was confirmed by Ahmed.' },
  { id: 'q15', prompt: 'Would Bibi rather always wear…', a: 'Sandals', b: 'High heels', answer: 'a' },
  { id: 'q16', prompt: 'Would Bibi rather…', a: 'Have two live turkeys in her bedroom', b: 'Bathe with ten frogs every day', answer: 'a' },
  { id: 'q17', prompt: 'Would Bibi rather…', a: 'Only eat airplane food forever', b: 'Only eat while walking', answer: 'b' },
  { id: 'q18', prompt: 'Would Bibi rather…', a: 'Do the worm through every doorway', b: 'Act like a pigeon for 30 seconds whenever someone asks her a question', answer: 'a' },
  { id: 'q19', prompt: 'Would Bibi rather have…', a: 'Hair down to her lower back forever', b: 'A shaved head forever', answer: 'a' },
  { id: 'q20', prompt: 'Would Bibi rather…', a: 'Never wash her hair again', b: 'Never change her sheets again', answer: null, note: 'Please confirm which option she chose.' },
  { id: 'q21', prompt: 'Would Bibi rather only eat…', a: 'Fast food', b: 'Raw food', answer: 'a' }
];

// Time offsets refer to the specific album recordings below. They are starting
// estimates, so a host can rehearse and save the exact word boundary.
const recordings = {
  s01: ['OzVpn_BLSTw', 9, 23.1],
  s02: ['cULQhvuq1Zc', 0, 10],
  s03: ['dfk6i41GCNo', 1, 13.7],
  s04: ['rVORdn4Xpzk', 87, 98.1],
  s05: ['_VXUiAJi5KY', 0, 7.5],
  s06: ['Kr4EQDVETuA', 75, 86.4],
  s07: ['duKDG5Wq6L4', 11, 24.1],
  s08: ['Y943FiZ-Uqw', 42, 52.1],
};

// The old cues identify unedited songs in rooms created before phrase rounds.
export const wordCues = {
  s01: {prompt: 'We’re burning up the', answer: 'roof', stop: 24.2},
  s02: {prompt: 'And all I am is a', answer: 'man', stop: 8.7},
  s03: {prompt: 'Remember me for', answer: 'centuries', stop: 15.2},
  s04: {prompt: 'Ever since I was a kid, I been', answer: 'legit', stop: 99.7},
  s05: {prompt: 'Go shorty, it’s your', answer: 'birthday', stop: 6.6},
  s06: {prompt: 'Billie Jean is not my', answer: 'lover', stop: 88.5},
  s07: {prompt: 'You would not believe your', answer: 'eyes', stop: 23},
  s08: {prompt: 'Wanna be my', answer: 'chammak challo', stop: 53.4},
};

// Every starter song asks for a phrase, judged by the host.
export const initialSongs = [
  { id: 's01', title: 'Fire Fire', artist: 'Shimza, AR/CO & Kasango', prompt: 'Energy on the dance floor…', answer: 'We’re burning up the roof', sourceUrl: 'https://music.amazon.com/tracks/B0F9ZTS4GK', note: 'Fire Fire is the full title of the requested Shimza and AR/CO song.' },
  { id: 's02', title: 'Sweater Weather', artist: 'The Neighbourhood', prompt: '…a man…', answer: 'I want the world in my hands', sourceUrl: 'https://www.youtube.com/watch?v=GCdwKhTtNNw', note: '' },
  { id: 's03', title: 'Centuries', artist: 'Fall Out Boy', prompt: 'But you will remember me…', answer: 'Remember me for centuries', sourceUrl: 'https://www.universal-music.de/falloutboy/news/fall-out-boy-performen-centuries-bei-jimmy-kimmel-live-230048', note: 'Selected for the Fall Out Boy slot. You can change it here.' },
  { id: 's04', title: 'Timeless', artist: 'The Weeknd & Playboi Carti', prompt: 'Ever since', answer: 'I was a kid, I been legit', sourceUrl: 'https://euphoriamedia.co.uk/song/The%20Weeknd%20%26%20Playboi%20Carti/Timeless', note: '' },
  { id: 's05', title: 'In da Club', artist: '50 Cent', prompt: '…it’s your birthday…', answer: 'We gon’ party like it’s your birthday', sourceUrl: 'https://music.apple.com/sc/song/1440907550', note: '' },
  { id: 's06', title: 'Billie Jean', artist: 'Michael Jackson', prompt: '…becomes the truth…', answer: 'Billie Jean is not my lover', sourceUrl: 'https://www.mjworld.net/music/thriller/billie-jean/', note: '' },
  { id: 's07', title: 'Fireflies', artist: 'Owl City', prompt: 'You would not believe your eyes…', answer: 'If ten million fireflies', sourceUrl: 'https://music.apple.com/us/song/1585744432', note: '' },
  { id: 's08', title: 'Chammak Challo', artist: 'Akon & Hamsika Iyer', prompt: '…tu na nakhre dikha…', answer: 'Wanna be my Chammak Challo', sourceUrl: 'https://www.youtube.com/watch?v=tLVM7WQN6_E', note: '' }
].map(song => {
  const [youtubeId, start, stop] = recordings[song.id];
  return { ...song, phraseVersion: 1, youtubeId, start, stop, timingChecked: false, playback: 'youtube', audioName: '', enabled: true };
});
