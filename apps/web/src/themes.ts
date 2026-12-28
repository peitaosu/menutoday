type Colors = [base: string, content: string, primary: string, secondary: string];

type EditorialColors = {
  base: [paper: string, inset: string, border: string, content: string];
  card: string;
  primary: [color: string, content: string];
  secondary: [color: string, content: string];
  status: [info: string, success: string, warning: string, error: string];
  errorContent: string;
};

type Palette = { light: Colors; dark: Colors } | {
  system?: true;
  radius: [box: string, field: string, selector: string];
  border: string;
  depth: 0 | 1;
  noise: 0 | 1;
  light: EditorialColors;
  dark: EditorialColors;
};

function collection<Group extends string, Name extends string>(key: Group, palettes: Record<Name, Palette>) {
  const themes = (Object.keys(palettes) as Name[]).flatMap((name) => {
    const palette = palettes[name];
    const base = { key: `${key}_${name}` as const, value: `${key}-${name}`, palette };
    return [
      { ...base, dark: false },
      { ...base, value: `${base.value}-dark`, dark: true }
    ];
  });
  return { key, themes };
}

export const collections = [
  collection("tea", {
    jasmine: { light: ["#f8f7e9", "#273522", "#416528", "#e1ebc9"], dark: ["#161e13", "#f0f2d9", "#beda83", "#354526"] },
    osmanthus: { light: ["#fff7e2", "#392911", "#8a4b00", "#ffe19a"], dark: ["#211907", "#fff4da", "#ffca52", "#513815"] },
    oolong: { light: ["#f6f1e6", "#322a1f", "#6b4930", "#e8dbc2"], dark: ["#211811", "#f6e9cf", "#dbb27e", "#463423"] },
    lotus: { light: ["#fcf5ef", "#462e35", "#963966", "#f7dce3"], dark: ["#27181f", "#ffe9e5", "#f5a5bc", "#512939"] },
    puer: { light: ["#f8efe5", "#381d16", "#842c19", "#f1cdb6"], dark: ["#23100e", "#fbe3cc", "#ef9069", "#52271c"] },
    bamboo: { light: ["#f3f6e9", "#163b30", "#126347", "#cbe8ce"], dark: ["#0c211a", "#e5f4dd", "#83d99e", "#214632"] },
    butterfly: { light: ["#f8f5f2", "#282441", "#423d9b", "#e0ddff"], dark: ["#191630", "#f2edff", "#aaaaff", "#353364"] },
    porcelain: { light: ["#fbfaf2", "#192d42", "#154e92", "#d4e7f3"], dark: ["#0a1a2d", "#fff7e8", "#82bafa", "#203d60"] }
  }),
  collection("market", {
    radish: { light: ["#fff4ee", "#411a21", "#b1063e", "#ffcddd"], dark: ["#2a0c19", "#ffe7eb", "#ff769a", "#5e1432"] },
    lime: { light: ["#f7fadc", "#252f0c", "#486000", "#deef83"], dark: ["#191e06", "#f4fbd0", "#c8ee38", "#3b490c"] },
    squash: { light: ["#fff0db", "#3f200b", "#a13600", "#ffc880"], dark: ["#291506", "#ffebcc", "#ff9936", "#5c2a07"] },
    kale: { light: ["#eff8e8", "#102f1e", "#00582c", "#b9edb0"], dark: ["#082013", "#e0f9d7", "#58e48a", "#164f2a"] },
    corn: { light: ["#fff8d4", "#352508", "#785000", "#ffe066"], dark: ["#221e0a", "#fff9d2", "#ffdf38", "#51410b"] },
    dragonfruit: { light: ["#fff4f6", "#410f31", "#ac006d", "#ffc6ea"], dark: ["#2b0d22", "#ffe8fa", "#ff78d2", "#631648"] },
    artichoke: { light: ["#f2f7ef", "#143433", "#00635f", "#a9edda"], dark: ["#082321", "#ddf9e9", "#48efcb", "#115049"] },
    grape: { light: ["#fbf3f6", "#301635", "#6a1ba6", "#e8c9ff"], dark: ["#210f2d", "#fceaff", "#d98bff", "#4b206b"] }
  }),
  collection("bakery", {
    rose: { light: ["#ffefec", "#50242d", "#a43451", "#ffd7d8"], dark: ["#301b21", "#ffede9", "#ffb1b9", "#5d313e"] },
    butter: { light: ["#fff9de", "#402b16", "#834818", "#ffeba1"], dark: ["#2c200f", "#fff6d8", "#ffdc8a", "#56401e"] },
    macaron: { light: ["#f0f8ee", "#243e36", "#166050", "#bdebdc"], dark: ["#192825", "#e3fff0", "#9de5cf", "#2e5147"] },
    cherry: { light: ["#fff4e8", "#461619", "#a60e27", "#ffccbf"], dark: ["#320f13", "#ffe9de", "#ff8781", "#622126"] },
    lavender: { light: ["#fbf3fa", "#392842", "#69418a", "#ecd9ff"], dark: ["#251d30", "#f8efff", "#d3b5fa", "#493658"] },
    madeleine: { light: ["#fff2e0", "#492914", "#92401b", "#ffdab1"], dark: ["#301e16", "#fff0db", "#ffb37a", "#58341f"] },
    coconut: { light: ["#fcf8ef", "#38322b", "#5f5243", "#e9dfcd"], dark: ["#27231e", "#fff9e9", "#e3d4b9", "#4b4135"] },
    mochi: { light: ["#fff4f2", "#412638", "#853961", "#f9d4eb"], dark: ["#2e1b28", "#ffeff8", "#f4afda", "#57324a"] }
  }),
  collection("supper", {
    vermouth: { light: ["#f7f1df", "#272409", "#605616", "#e7dfa8"], dark: ["#151507", "#f6f1d4", "#d5c561", "#3b3711"] },
    lobster: { light: ["#fff6eb", "#361813", "#ac2515", "#ffd3bd"], dark: ["#1b0d0a", "#ffe9d2", "#ff7760", "#531d14"] },
    oyster: { light: ["#f5f2e9", "#182d34", "#264f62", "#cfdee0"], dark: ["#0f1a21", "#f7f1de", "#a8d3e1", "#2a3d48"] },
    fig: { light: ["#f7efe9", "#31142b", "#68204f", "#e8ccd9"], dark: ["#1b0b19", "#fbe8ed", "#d88bb3", "#47203c"] },
    truffle: { light: ["#f4efe5", "#211916", "#422d24", "#ddd0bf"], dark: ["#100d0b", "#f3e7d8", "#c9a181", "#39261e"] },
    olive: { light: ["#f5f3e2", "#252714", "#424c23", "#dbdfb5"], dark: ["#121609", "#f4efd4", "#bbc678", "#303a18"] },
    port: { light: ["#faf0e9", "#310f16", "#700c27", "#ecc8c7"], dark: ["#1a080e", "#ffe6df", "#ef8591", "#4e1223"] },
    caviar: { light: ["#faf7ef", "#161820", "#171e37", "#dadce6"], dark: ["#090b12", "#fcf5e5", "#bdc9f5", "#242947"] }
  }),
  collection("editorial", {
    tomato: {
      system: true,
      radius: ["0.75rem", "0.5rem", "2rem"], border: "1px", depth: 0, noise: 0,
      light: {
        base: ["#faf8f5", "#f3efe9", "#ece5de", "#32231d"], card: "#ffffff",
        primary: ["#c6371c", "#fffaf7"], secondary: ["#fff0e9", "#7a2716"],
        status: ["#3b7a9e", "#59734c", "#d9822b", "#c83a2b"], errorContent: "#fffaf7"
      },
      dark: {
        base: ["#1b1512", "#241c18", "#332721", "#f5ede6"], card: "#241c18",
        primary: ["#f06543", "#1b1512"], secondary: ["#3a241b", "#ffd9cc"],
        status: ["#7cb8db", "#7ea06d", "#e59a47", "#e05a4b"], errorContent: "#1b1512"
      }
    },
    saffron: {
      radius: ["0.5rem", "0.375rem", "1rem"], border: "1px", depth: 1, noise: 0,
      light: {
        base: ["#fbf8ee", "#f4eedd", "#eae1c8", "#3a2e18"], card: "#fffdf5",
        primary: ["#9c6210", "#fffaf0"], secondary: ["#f6ecd2", "#74520e"],
        status: ["#3a759c", "#5e7a3c", "#d0961f", "#bf3f2e"], errorContent: "#fffaf0"
      },
      dark: {
        base: ["#1c160c", "#26200f", "#362d15", "#f3ead2"], card: "#26200f",
        primary: ["#d98a1f", "#1c160c"], secondary: ["#3a2d12", "#f0d79a"],
        status: ["#78b3d9", "#8fae6a", "#e3b53a", "#d96a55"], errorContent: "#1c160c"
      }
    },
    matcha: {
      radius: ["0.875rem", "0.5rem", "1.5rem"], border: "1px", depth: 0, noise: 1,
      light: {
        base: ["#f9f9ee", "#f0f1df", "#e3e5cc", "#2b3220"], card: "#fcfdf4",
        primary: ["#5c7030", "#f8fbea"], secondary: ["#edf0d6", "#43521c"],
        status: ["#3a758c", "#3d7a54", "#d29a3a", "#b8432f"], errorContent: "#f9f9ee"
      },
      dark: {
        base: ["#171a10", "#21261a", "#2f3623", "#eef0dc"], card: "#21261a",
        primary: ["#a8c05a", "#171a10"], secondary: ["#2b3317", "#d5e39a"],
        status: ["#74b0c9", "#7db08a", "#dcae4a", "#d96a55"], errorContent: "#171a10"
      }
    },
    plum: {
      radius: ["1rem", "1.25rem", "2rem"], border: "1.5px", depth: 0, noise: 0,
      light: {
        base: ["#fbf6f3", "#f4eae7", "#eadbd8", "#33232b"], card: "#fffafa",
        primary: ["#93395a", "#fdf2f7"], secondary: ["#f6e4eb", "#6b2140"],
        status: ["#3f6f99", "#4a7a52", "#cc8834", "#b23a3a"], errorContent: "#fbf6f3"
      },
      dark: {
        base: ["#1c1418", "#261b21", "#362730", "#f2e6ec"], card: "#261b21",
        primary: ["#d97ba0", "#1c1418"], secondary: ["#3a2530", "#f0c4d8"],
        status: ["#7eb0db", "#85b08d", "#dca44a", "#d96a6a"], errorContent: "#1c1418"
      }
    },
    cocoa: {
      radius: ["0.75rem", "0.5rem", "1rem"], border: "1.5px", depth: 1, noise: 1,
      light: {
        base: ["#f8f2eb", "#f0e6d9", "#e4d5c3", "#352516"], card: "#fffaf3",
        primary: ["#a8541c", "#fdf7ef"], secondary: ["#f4e3d0", "#6e3a12"],
        status: ["#3c6f91", "#53703c", "#c78f2a", "#b5402f"], errorContent: "#f8f2eb"
      },
      dark: {
        base: ["#1a130d", "#251b12", "#36291c", "#f2e8dc"], card: "#251b12",
        primary: ["#e08a4a", "#1a130d"], secondary: ["#392514", "#f0cba4"],
        status: ["#78add1", "#96b87e", "#e0b054", "#d9705a"], errorContent: "#1a130d"
      }
    },
    cinnabar: {
      radius: ["0.25rem", "0.25rem", "0.5rem"], border: "1.5px", depth: 0, noise: 1,
      light: {
        base: ["#f7f5f1", "#eeebe4", "#e0dcd2", "#26211b"], card: "#fdfcfa",
        primary: ["#a83a24", "#fdf4f0"], secondary: ["#f3e3dc", "#71291a"],
        status: ["#3a6e8c", "#4f7a4a", "#c2882e", "#b23434"], errorContent: "#f7f5f1"
      },
      dark: {
        base: ["#16130f", "#201b16", "#2e2820", "#efe9df"], card: "#201b16",
        primary: ["#e06a4a", "#16130f"], secondary: ["#38221a", "#f0c0ac"],
        status: ["#78acc9", "#8fae7a", "#dcab4e", "#d96a6a"], errorContent: "#16130f"
      }
    },
    yuzu: {
      radius: ["1rem", "0.75rem", "2rem"], border: "1px", depth: 1, noise: 0,
      light: {
        base: ["#fcfaf0", "#f5f1de", "#eae3c5", "#2f2a17"], card: "#fffef8",
        primary: ["#946500", "#fffdf5"], secondary: ["#f8efd0", "#6e4e06"],
        status: ["#3a7594", "#4f7a44", "#d4901c", "#bf3f2e"], errorContent: "#fffdf5"
      },
      dark: {
        base: ["#18160c", "#221f11", "#312c18", "#f4efd8"], card: "#221f11",
        primary: ["#e8b42c", "#18160c"], secondary: ["#383014", "#f2db94"],
        status: ["#78b3d1", "#86b376", "#eab642", "#e06a55"], errorContent: "#18160c"
      }
    },
    strawberry: {
      radius: ["1.125rem", "1.5rem", "2rem"], border: "1.5px", depth: 1, noise: 0,
      light: {
        base: ["#fcf7f7", "#f5ecee", "#eadbe0", "#361e24"], card: "#fffbfb",
        primary: ["#c9324b", "#fff7f8"], secondary: ["#fce4e8", "#821d30"],
        status: ["#3d7299", "#4a7a52", "#cf8a2e", "#b52b38"], errorContent: "#fff7f8"
      },
      dark: {
        base: ["#1c1215", "#26191d", "#36242a", "#f6e6e9"], card: "#26191d",
        primary: ["#f06277", "#1c1215"], secondary: ["#3d1f27", "#f8bcc6"],
        status: ["#7bb0d9", "#82b08a", "#e0a64b", "#e85a68"], errorContent: "#1c1215"
      }
    },
    blueberry: {
      radius: ["0.625rem", "0.375rem", "1rem"], border: "1px", depth: 0, noise: 0,
      light: {
        base: ["#f7f8fc", "#edf0f7", "#dde2ef", "#1e2436"], card: "#fcfdff",
        primary: ["#3b5399", "#f7f9ff"], secondary: ["#e5eaf8", "#283a6e"],
        status: ["#2d7699", "#3f7a5a", "#c98a2c", "#bd3b46"], errorContent: "#f7f9ff"
      },
      dark: {
        base: ["#12151f", "#1a1e2c", "#262c3f", "#e6eaf5"], card: "#1a1e2c",
        primary: ["#7894e0", "#12151f"], secondary: ["#222a44", "#bdcdf5"],
        status: ["#6cb5d9", "#7ab394", "#dfa84c", "#e06a75"], errorContent: "#12151f"
      }
    },
    taro: {
      radius: ["1rem", "1rem", "2rem"], border: "1px", depth: 0, noise: 1,
      light: {
        base: ["#faf8fc", "#f1edf7", "#e3dcef", "#2b2135"], card: "#fefcff",
        primary: ["#724b94", "#fcfaff"], secondary: ["#efe6f8", "#4f316b"],
        status: ["#3a7299", "#4b7a59", "#cc8b30", "#bd3b4c"], errorContent: "#fcfaff"
      },
      dark: {
        base: ["#17131d", "#211b29", "#2f263b", "#eee8f5"], card: "#211b29",
        primary: ["#b38ad6", "#17131d"], secondary: ["#2e223d", "#dec7f2"],
        status: ["#78b0d9", "#82b090", "#dfa84f", "#e06a7a"], errorContent: "#17131d"
      }
    },
    mint: {
      radius: ["0.5rem", "0.375rem", "2rem"], border: "1px", depth: 0, noise: 0,
      light: {
        base: ["#f5faf8", "#eaf3ef", "#d7e7e0", "#1a2e29"], card: "#fbfefd",
        primary: ["#1f7a68", "#f4fcf9"], secondary: ["#dff2ec", "#135447"],
        status: ["#2d7396", "#347a4f", "#c98a28", "#c23c3c"], errorContent: "#f4fcf9"
      },
      dark: {
        base: ["#101a18", "#172522", "#223632", "#e3f2ee"], card: "#172522",
        primary: ["#4ec2ab", "#101a18"], secondary: ["#193831", "#9ee8d8"],
        status: ["#6cb3d6", "#70b58a", "#dfa848", "#e06a6a"], errorContent: "#101a18"
      }
    },
    peach: {
      radius: ["1rem", "0.75rem", "2rem"], border: "1px", depth: 0, noise: 1,
      light: {
        base: ["#fdf8f5", "#f7ede7", "#eddcd2", "#38231c"], card: "#fffcfa",
        primary: ["#b64b2b", "#fff9f6"], secondary: ["#fce9e1", "#82361f"],
        status: ["#3c7396", "#527848", "#d48c28", "#bf3932"], errorContent: "#fff9f6"
      },
      dark: {
        base: ["#1d1411", "#271b17", "#382721", "#f6eae5"], card: "#271b17",
        primary: ["#f08a69", "#1d1411"], secondary: ["#3d241c", "#f7c7b7"],
        status: ["#78b0d4", "#86b07c", "#e3a848", "#e0655e"], errorContent: "#1d1411"
      }
    },
    sesame: {
      radius: ["0.375rem", "0.25rem", "0.5rem"], border: "1.5px", depth: 0, noise: 1,
      light: {
        base: ["#f7f6f4", "#eeece8", "#dfdcd6", "#22201d"], card: "#fdfcfa",
        primary: ["#3e3a35", "#faf9f7"], secondary: ["#eae7e1", "#2e2b27"],
        status: ["#426d85", "#4a734c", "#c2842a", "#b83b35"], errorContent: "#faf9f7"
      },
      dark: {
        base: ["#141312", "#1e1c1a", "#2c2926", "#eeebe6"], card: "#1e1c1a",
        primary: ["#c4beb4", "#141312"], secondary: ["#292623", "#e3ded6"],
        status: ["#7ca8c2", "#82ad84", "#dba248", "#db6963"], errorContent: "#141312"
      }
    },
    pistachio: {
      radius: ["0.875rem", "0.625rem", "2rem"], border: "1px", depth: 1, noise: 0,
      light: {
        base: ["#f7faf4", "#edf3e8", "#dce7d4", "#202e1f"], card: "#fcfef9",
        primary: ["#497845", "#f7fcf5"], secondary: ["#e5f0df", "#31542e"],
        status: ["#377394", "#387a4e", "#cc8d2c", "#bd3e35"], errorContent: "#f7fcf5"
      },
      dark: {
        base: ["#121912", "#1a241a", "#263526", "#e5f0e3"], card: "#1a241a",
        primary: ["#84bd7e", "#121912"], secondary: ["#1e301d", "#bee3ba"],
        status: ["#73b0d1", "#75b58a", "#dfa84c", "#e06d65"], errorContent: "#121912"
      }
    },
    seasalt: {
      radius: ["0.75rem", "0.5rem", "1.5rem"], border: "1px", depth: 1, noise: 0,
      light: {
        base: ["#f5f9fb", "#eaf2f6", "#d6e4ec", "#1b2b33"], card: "#fafdff",
        primary: ["#256f8a", "#f4fbfe"], secondary: ["#dfeff6", "#174c60"],
        status: ["#2d769e", "#3e7a5a", "#c98a2c", "#bf3e3b"], errorContent: "#f4fbfe"
      },
      dark: {
        base: ["#10181d", "#17232a", "#22333d", "#e3eff4"], card: "#17232a",
        primary: ["#5cb3d1", "#10181d"], secondary: ["#19313d", "#b0e0f0"],
        status: ["#6db5db", "#79b394", "#dfa84c", "#e06a67"], errorContent: "#10181d"
      }
    },
    caramel: {
      radius: ["0.875rem", "0.5rem", "2rem"], border: "2px", depth: 1, noise: 1,
      light: {
        base: ["#fbf7f0", "#f3eadc", "#e6d7c1", "#362414"], card: "#fffcf6",
        primary: ["#a5560f", "#fffaf2"], secondary: ["#f6e7d2", "#753f0b"],
        status: ["#3d7294", "#52753d", "#d4941e", "#bd3c2c"], errorContent: "#fffaf2"
      },
      dark: {
        base: ["#1b140d", "#251c12", "#36291a", "#f4eadc"], card: "#251c12",
        primary: ["#e59342", "#1b140d"], secondary: ["#3a2714", "#f2cca4"],
        status: ["#78add1", "#8bb076", "#e6b244", "#de6858"], errorContent: "#1b140d"
      }
    }
  }),
  {
    key: "classic",
    themes: (["autumn", "retro", "coffee"] as const).map((key) => ({ key, value: key, dark: false }))
  }
] as const;

export const themes = collections.flatMap((collection) =>
  collection.themes.map((item) => ({ ...item, collection }))
);
