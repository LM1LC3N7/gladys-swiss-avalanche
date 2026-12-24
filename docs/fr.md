# Bulletin d'avalanches suisse

Intégration non officielle pour Gladys Assistant : le **niveau de danger** et le
**bulletin d'avalanches complet** du
[SLF](https://www.slf.ch/fr/bulletin-davalanches-et-situation-nivologique/) pour
les régions suisses que vous choisissez. Données ouvertes : ni compte, ni clé.

> **Ce n'est pas un système de sécurité.** Pour toute décision en montagne,
> utilisez le
> [bulletin officiel](https://www.slf.ch/fr/bulletin-davalanches-et-situation-nivologique/)
> et votre propre évaluation sur place. Une lecture peut être en retard, un
> message peut ne pas arriver, et un niveau de danger est une estimation pour
> toute une région.
>
> Intégration sans lien avec le SLF ni le WSL, et non approuvée par eux. Leurs
> noms servent seulement à dire d'où viennent les données. Aucun logo n'est
> utilisé.
>
> Intégration jamais testée avec un vrai Gladys installé : elle a été essayée sur
> le vrai service du SLF (décembre 2026) et testée sur un Gladys simulé, avec des
> bulletins inventés.

## Ce que vous obtenez

Un appareil par région, avec :

| Fonctionnalité                | Valeurs                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Niveau de danger (-1 inconnu) | 1 faible, 2 limité, 3 marqué, 4 fort, 5 très fort ; **-1 inconnu**                                   |
| Niveau de danger (texte)      | le niveau en mots, avec la nuance du SLF si elle est donnée (3-, 3=, 3+), ou pourquoi il est inconnu |
| Bulletin d'avalanches         | tout le bulletin en vigueur (texte)                                                                  |

Quand un bulletin donne plusieurs niveaux (au-dessus et au-dessous d'une
altitude, début et fin de période), le niveau est le **plus haut**, et le texte
les donne tous.

### -1 ne veut pas dire « aucun danger »

Le niveau vaut -1, le texte de l'ancien bulletin n'est plus affiché et le texte
du niveau dit pourquoi, quand :

- le dernier bulletin a **expiré** et le nouveau n'est pas encore lu ;
- la région n'a pas de bulletin en vigueur, ou il n'a pas pu être lu ;
- le SLF ne donne pas de niveau pour la région (non évalué, pas de neige) ;
- le bulletin n'a pas pu être confirmé auprès du SLF depuis 3 heures (ou 3
  intervalles de lecture si c'est plus long), même si sa période court encore.

**Dans une scène, testez d'abord -1** : « niveau inférieur à 3 » est vrai pour
-1. Pour « le danger est faible ou limité », utilisez « niveau au moins 1 **et**
inférieur à 3 ».

Hors hiver, le SLF ne publie en général pas de bulletin : le niveau vaut -1, le
texte dit « aucun bulletin en vigueur (habituel hors hiver) » et l'intégration
reste connectée.

### Le bulletin complet

Le texte contient, dans cet ordre : niveau et région, validité, publication,
prochaine mise à jour annoncée, niveaux de la période, en bref, chaque problème
avalancheux (avec son niveau, son altitude, ses expositions et sa zone),
activité avalancheuse, manteau neigeux, conseils de déplacement, tendance,
rétrospective et prévisions météo, puis le lien, l'attribution et l'heure de la
lecture. Une partie que le SLF ne donne pas n'est pas citée.

Les mots sont ceux du SLF. L'intégration les remet en page : titres à elle, texte
simple au lieu du HTML, et deux problèmes avalancheux au même texte affichés une
seule fois, sous leurs deux noms.

Un bulletin n'est **pas coupé au milieu** : quand Gladys limite la longueur (2000
caractères dans une carte du widget, 1000 dans un événement de scène, 9000 dans
l'action de scène), une partie qui ne tient pas est retirée en entier et le texte
le dit, avec le lien vers le bulletin officiel.

Non affichés : les mesures météo en tableaux (`customData.CH.weather`),
l'évolution du danger (`dangerRatingEvolution`, non documentée par le SLF), le
regroupement des problèmes (`aggregation`) et les identifiants internes
(`bulletinID`, `problemID`). Les cartes, les profils de neige et les mesures sont
sur le site du SLF.

## Mise en place

1. Installez l'intégration depuis le store.
2. Dans **Régions du bulletin**, tapez des noms ou des codes séparés par des
   virgules, 10 au plus : `Davos, CH-7112`. Le bouton **Chercher une région**
   donne les noms et les codes. Un nom qui correspond à plusieurs régions n'est
   pas deviné : le statut demande le code.
3. Choisissez la langue (anglais, français, allemand, italien) et l'intervalle
   (60 minutes par défaut, de 30 à 120), puis enregistrez.
4. Ouvrez l'onglet **Découverte** et ajoutez les appareils.

Le SLF écrit d'abord en allemand : vers 17 h, les autres langues peuvent arriver
jusqu'à une heure plus tard. Un bulletin qui n'est pas dans la langue choisie est
affiché avec une ligne qui le dit.

Le bouton **Tester** affiche les niveaux de la dernière lecture. Il ne lit le SLF
que si une lecture est due.

## Scènes

- Déclencheur **Niveau de danger d'avalanche atteint** : choisissez la région et
  le niveau (2 à 5). Il part quand le niveau en vigueur l'atteint, une fois par
  période de bulletin : au niveau 4, les déclencheurs 2, 3 et 4 partent. La mise
  à jour du matin de la même période ne refait pas partir un niveau ; une hausse
  fait partir les nouveaux. Le bulletin suivant (chaque soir) les refait partir.
  Il part aussi pour un bulletin déjà en vigueur quand l'appareil est ajouté.
  Variables : région, niveau, niveau en texte, titre, texte (1000 caractères,
  parties entières), validité, lien.
- Si Gladys ne peut pas prendre l'événement, il est gardé et réessayé (1 minute,
  doublée jusqu'à 30 minutes, 50 essais au plus) jusqu'à la fin du bulletin ou
  jusqu'à ce que le niveau baisse. Un événement refusé par Gladys (HTTP 400, 404)
  n'est pas renvoyé, et le statut le dit.
- Un niveau inconnu ne déclenche rien. Pour en être averti, faites une scène sur
  la fonctionnalité « Niveau de danger » égale à -1.
- Action **Bulletin d'avalanches** : le niveau et le bulletin en vigueur d'une
  région, d'après la dernière lecture (sans requête), pour un message. Sorties :
  région, niveau, niveau en texte, texte, début et fin de validité, lien.

## Tableau de bord

Le widget **Bulletin d'avalanches** affiche le niveau d'une région, sa validité et
une carte par partie du bulletin (8 au plus : les autres sont signalées, avec le
lien).

## Rythme et limites

- Une requête lit tout le pays (environ 80 Ko compressés), une fois par
  intervalle, quoi que vous fassiez : test, recherche, configuration enregistrée,
  nouvel appareil, redémarrage. Seule une langue pas encore lue est lue tout de
  suite. Un bulletin inchangé n'est pas téléchargé à nouveau.
- Une lecture due peu avant la fin d'un bulletin est repoussée juste après (1 à 4
  minutes, tirées au hasard pour que toutes les maisons ne demandent pas
  ensemble). Le niveau peut donc être inconnu quelques minutes vers 17 h.
- Quand le SLF demande de ralentir (429) ou est en panne (5xx), les lectures
  s'arrêtent un moment : son `Retry-After`, sinon 1 minute doublée à chaque échec,
  6 heures au plus. La pause survit à un redémarrage.
- Une réponse inattendue (page d'erreur, fichier abîmé ou vide) est une erreur,
  dite dans le statut, pas un bulletin vide.
- Quand `/data` est illisible, rien n'est lu ni envoyé et le statut le dit ;
  nouvel essai toutes les 10 secondes.

## Données et licence

Source : **WSL Institute for Snow and Avalanche Research SLF** (Institut pour
l'étude de la neige et des avalanches), [www.slf.ch](https://www.slf.ch/fr/), sous
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.fr). Modification
faite : texte remis en page, voir « Le bulletin complet ». Les observations de
terrain et les remarques sur le bulletin lui-même vont au SLF :
<https://pro.slf.ch/reply/public/#/>. Les problèmes de cette intégration vont sur
sa [page GitHub](https://github.com/LM1LC3N7/gladys-swiss-avalanche/issues), pas
au SLF.
