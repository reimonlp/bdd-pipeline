;; Extensión del proyecto al mutador APS: la regla 6 de mutator-spec.md ("una
;; fecha o fecha-hora ISO-8601 se corre una cantidad distinta de cero acorde a
;; su precisión"), que el mutador portable no implementa (cae en el dither).
;; Una celda que es una fecha AAAA-MM-DD o una fecha-hora AAAA-MM-DDTHH:MM:SS
;; real produce varias mutaciones deterministas que conservan formato y
;; precisión: fechas ±1 día; fecha-horas ±1 segundo y ±1 día. Cualquier otra
;; celda no se toca aquí (sigue con el dither del mutador).
(ns date-mutation
  (:require [clojure.string :as str])
  (:import [java.time LocalDate LocalDateTime]
           [java.time.format DateTimeFormatter]))

(def ^:private formato-fecha-hora (DateTimeFormatter/ofPattern "yyyy-MM-dd'T'HH:mm:ss"))

(defn- leer-fecha [s]
  (when (re-matches #"\d{4}-\d{2}-\d{2}" s)
    (try (LocalDate/parse s) (catch Exception _ nil))))

(defn- leer-fecha-hora [s]
  (when (re-matches #"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}" s)
    (try (LocalDateTime/parse s) (catch Exception _ nil))))

(defn date-mutants
  "Mutaciones de `valor` si es una fecha o fecha-hora ISO real; si no, nil.
  Orden estable: -1 segundo, +1 segundo, -1 día, +1 día (sin los segundos en fechas)."
  [valor]
  (let [s (str/trim valor)]
    (if-let [f (leer-fecha s)]
      [(str (.minusDays f 1)) (str (.plusDays f 1))]
      (when-let [t (leer-fecha-hora s)]
        (mapv #(.format ^LocalDateTime % formato-fecha-hora)
              [(.minusSeconds t 1) (.plusSeconds t 1) (.minusDays t 1) (.plusDays t 1)])))))

(defn mutants
  "Todas las mutaciones de la celda. `fallback` es (fn [path valor]) -> una mutación (el dither de APS),
  `indice` elige el ítem de una lista con comas (la regla 1 aplica recursivamente a un ítem)."
  [fallback indice path valor]
  (let [s (str/trim valor)]
    (if (str/includes? s ",")
      (let [partes (mapv str/trim (str/split s #","))
            i (indice path valor (count partes))]
        (mapv #(str/join ", " (assoc partes i %))
              (mutants fallback indice (str path "[]") (partes i))))
      (or (date-mutants valor) [(fallback path valor)]))))
