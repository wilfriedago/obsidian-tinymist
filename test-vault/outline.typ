// A document long enough to need an outline. Exercises nesting, a skipped
// level, a heading inside a block, and bindings and labels that are document
// symbols but not headings.

#let title = "Outline fixture"
#let note(body) = text(fill: gray, body)

= Introduction
#lorem(60)

== Background with *markup*
#let inner = 1
#lorem(40)

=== Deep
#lorem(30)

==== Deeper
#lorem(30)

= Methods <methods>
#lorem(60)

#block[
  == Inside a block
  #lorem(30)
]

==== A skipped level
#lorem(30)

#heading(level: 2)[Made by a function call]
#lorem(30)

= Conclusion
#lorem(60)
