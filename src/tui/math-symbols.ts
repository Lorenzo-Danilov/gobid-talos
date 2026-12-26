const pairs = (source: string): ReadonlyMap<string, string> =>
  new Map(source.trim().split(/\s+/).map(pair => { const at = pair.indexOf(":"); return [pair.slice(0, at), pair.slice(at + 1)] as const; }));
const letters = (from: string, to: string): ReadonlyMap<string, string> => { const target = [...to]; return new Map([...from].map((char, index) => [char, target[index]!])); };

export const ORDINARY = pairs(`alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ
  pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ
  Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω infty:∞ partial:∂ nabla:∇ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ emptyset:∅ varnothing:∅ forall:∀ exists:∃ nexists:∄ neg:¬ lnot:¬
  angle:∠ triangle:△ square:□ blacksquare:■ qed:∎ top:⊤ bot:⊥ prime:′ degree:° dots:… ldots:… cdots:⋯ vdots:⋮ ddots:⋱ dotsc:… dotsb:⋯ imath:ı jmath:ȷ
  dagger:† star:⋆ checkmark:✓ lbrack:[ rbrack:] $:$ %:% #:# _:_ &:&`);

export const RELATIONS = pairs(`le:≤ leq:≤ leqslant:≤ ge:≥ geq:≥ geqslant:≥ ne:≠ neq:≠ lt:< gt:> approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫
  in:∈ notin:∉ ni:∋ subset:⊂ supset:⊃ subseteq:⊆ supseteq:⊇ subsetneq:⊊ to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ longrightarrow:⟶ longleftarrow:⟵
  Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ implies:⟹ impliedby:⟸ iff:⟺ Longrightarrow:⟹ mapsto:↦ longmapsto:⟼ hookrightarrow:↪ uparrow:↑ downarrow:↓
  perp:⊥ parallel:∥ mid:| nmid:∤ vdash:⊢ models:⊨ therefore:∴ because:∵ prec:≺ succ:≻ preceq:⪯ succeq:⪰ asymp:≍ coloneqq::=`);

export const BINARY = pairs(`pm:± mp:∓ times:× div:÷ cdot:· ast:∗ circ:∘ bullet:• cup:∪ cap:∩ setminus:∖ wedge:∧ land:∧ vee:∨ lor:∨ oplus:⊕ ominus:⊖ otimes:⊗ odot:⊙ bmod:mod`);

export const LARGE = pairs("sum:∑ prod:∏ coprod:∐ bigcup:⋃ bigcap:⋂ bigvee:⋁ bigwedge:⋀ bigoplus:⨁ bigotimes:⨂ lim:lim max:max min:min sup:sup inf:inf limsup:limsup liminf:liminf argmax:argmax argmin:argmin");
export const INTEGRALS = pairs("int:∫ iint:∬ iiint:∭ oint:∮");
export const FUNCTIONS: ReadonlySet<string> = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ker gcd deg arg hom Pr".split(" "));
export const OPENERS = pairs("(:( [:[ {:{ langle:⟨ lfloor:⌊ lceil:⌈ lvert:| lVert:‖");
export const CLOSERS = pairs("):) ]:] }:} rangle:⟩ rfloor:⌋ rceil:⌉ rvert:| rVert:‖");
export const ACCENTS = pairs("hat:\u{302} widehat:\u{302} bar:\u{304} vec:\u{20d7} tilde:\u{303} widetilde:\u{303} dot:\u{307} ddot:\u{308} overline:\u{305} underline:\u{332}");
export const SPACES = new Map([[",", " "], [":", " "], [";", " "], [" ", " "], ["quad", "  "], ["qquad", "    "], ["!", ""]]);
export const IGNORED: ReadonlySet<string> = new Set("limits nolimits displaystyle textstyle scriptstyle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr nonumber notag".split(" "));
export const PLAIN_FONTS: ReadonlySet<string> = new Set(["mathrm", "mathbf", "mathit", "mathsf", "mathtt", "boldsymbol", "bm"]);
export const TEXT_FONTS: ReadonlySet<string> = new Set(["text", "textrm", "textbf", "textit", "textsf", "texttt", "mbox"]);
export const BLACKBOARD = letters("CHNPQRZ", "ℂℍℕℙℚℝℤ");
export const SCRIPT = letters("BEFHILMR", "ℬℰℱℋℐℒℳℛ");
export const NEGATED = letters("=∈<>≤≥≡∼≈⊂⊆∃∣|∥", "≠∉≮≯≰≱≢≁≉⊄⊈∄∤∤∦");
export const VULGAR = pairs("1/2:½ 1/3:⅓ 2/3:⅔ 1/4:¼ 3/4:¾ 1/5:⅕ 2/5:⅖ 3/5:⅗ 4/5:⅘ 1/6:⅙ 5/6:⅚ 1/8:⅛ 3/8:⅜ 5/8:⅝ 7/8:⅞");

const SUPERSCRIPTS = letters("0123456789+−=()abcdefghijklmnoprstuvwxyzABDEGHIJKLMNOPRTUVWβγδθϕφχ′*∗∘°", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂᵝᵞᵟᶿᵠᵠᵡ′**°°");
const SUBSCRIPTS = letters("0123456789+−=()aehijklmnoprstuvxβγρϕφχ", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵩᵪ");

export function scriptText(text: string, place: "sup" | "sub"): string {
  if (!text) return "";
  const map = place === "sup" ? SUPERSCRIPTS : SUBSCRIPTS, converted = [...text].map(char => map.get(char));
  if (converted.every(char => char !== undefined)) return converted.join("");
  return (place === "sup" ? "^" : "_") + ([...text].length === 1 ? text : `(${text})`);
}
