# Annotations (d-)

Annotations are additional grammar that don't modify the logical meaning of the
text, and simply add notes or metadata. These annotations are also called "free"
prefixes and suffixes as they can be added freely before and after many elements
of the grammar.

## Free scope

By default annotations are somewhat related only to the word they are attached
to. However the scope can be changed by prefixing the annotation with __DU__:

- __du__: Annotation refers to the annotated predicate, its explicit bindings and its following chaining.
- __duo__: Annotation refers to the entire sentence.

## Free prefixes DI

__DI__ contains all particles starting with _di-_ and are prefixes to other
elements of the grammar. They currently contains particles related to "focus":

- __di__: Attention focus: the listener should be extra attentive to the
  following word. Maybe it would be especially prone to confusion? 
- __die__: Contrastive focus: It's that thing and not something else that was
  expected. 
- __dia__: Newsworthiness focus: Marks the part of the sentence containing the
  most important new information.

## Free interjection DE (suffix)

__DE__ contains all particles starting with _de-_ and is a suffix to other
elements of the grammar. It is followed by a single predicate which can be
prefixed by __SI/ZI__. However it doesn't support chains of predicates, unless
they are wrapped in __pe ... pei__.

__de__ uses this predicate as an interjection. Using a borrowing can be used
to make onomatopoeia, like `de uahaha` for laughter. Using a predicate word
could be compared to emojis or lojban's attitudinals, like `de gali` (love/❤️).

__dei__ uses this predicate as a metadata tag or _#hashtag_.

## Free parenthetical DA...DAI (suffix)

The families __DA__ and __DAI__ have single members __da__ and __dai__
respectively. __DA__ allows starting a parenthetical note which is ended by
__DAI__. This note can be any valid eberban text.

If the note is not grammatical, it still ends at the next __dai__ preceded by a space or pause. The
ungrammatical part, from the start of the sentence where the text stopped being grammatical, is kept
as is, and a __ra__ inside it erases it.