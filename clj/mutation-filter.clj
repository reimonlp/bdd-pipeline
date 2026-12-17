;; Punto de entrada de `bdd-pipeline acceptance-mutate`: gherkin-mutator de APS con
;; el filtro de equivalentes del proyecto (mutator-spec.md, "Equivalent Mutation
;; Filters"). El filtro se aplica en el descubrimiento, antes de crear cada
;; entrada de mutación; las filtradas no se ejecutan, no cuentan en `total` y
;; se informan por stderr como omitidas. El criterio vive en
;; el módulo de equivalencias del proyecto, empaquetado por `bdd-pipeline
;; acceptance-mutate` en tmp/mutation-equivalence.mjs del directorio actual. El
;; mutador y el runner adapter quedan intactos.
(require '[aps.mutation :as mutation]
         '[aps.cli.gherkin-mutator :as cli]
         '[babashka.process :as p]
         '[cheshire.core :as json])

;; Extensión de regla 6 (fechas ISO ± en el tiempo): ver date-mutation.clj, junto a este archivo
;; (no en el directorio actual, que es el del proyecto).
(load-file (str (.getParent (java.io.File. *file*)) "/date-mutation.clj"))
(require '[date-mutation :as dm])

(defn- list-index [path value n]
  (int (mod (@#'mutation/fnv64a path value) n)))

(defn- discover-with-dates
  "Como aps.mutation/discover, pero una celda fecha produce varias mutaciones."
  [feature]
  (vec
   (for [[scenario-index scenario] (map-indexed vector (:scenarios feature))
         [example-index example] (map-indexed vector (:examples scenario))
         key (sort (keys example))
         :let [original (get example key)
               path (format "$.scenarios[%d].examples[%d].%s" scenario-index example-index (name key))]
         mutated (distinct (dm/mutants mutation/mutate-value list-index path original))
         :when (not= mutated original)]
     (array-map :Path path
                :Description (format "%s: %s -> %s" path original mutated)
                :Original original
                :Mutated mutated
                :scenario scenario-index
                :example example-index
                :key key))))

(defn- equivalent-indexes [feature candidates]
  (if (empty? candidates)
    #{}
    (let [{:keys [out exit err]} (p/shell {:in (json/generate-string {:feature feature :candidates candidates})
                                           :out :string :err :string :continue true}
                                          "node" "tmp/mutation-equivalence.mjs")]
      (when-not (zero? exit)
        (binding [*out* *err*] (println err))
        (throw (ex-info "el filtro de equivalentes falló" {:exit exit})))
      (set (json/parse-string out)))))

(def discover-all discover-with-dates)

(alter-var-root
 #'mutation/discover
 (fn [_]
   (fn [feature]
     (let [all (discover-all feature)
           candidates (mapv #(select-keys (assoc % :key (name (:key %)) :mutated (:Mutated %))
                                          [:scenario :example :key :mutated])
                            all)
           drop-idx (equivalent-indexes feature candidates)
           kept (vec (keep-indexed (fn [i m] (when-not (drop-idx i) m)) all))]
       (binding [*out* *err*]
         (doseq [i (sort drop-idx)]
           (println (str "equivalente omitida: " (:Description (all i)))))
         (println (str "equivalentes_omitidas=" (count drop-idx))))
       (vec (map-indexed (fn [i m] (assoc m :ID (str "m" (inc i)))) kept))))))


;; Sobrevivientes (`acceptance-mutate --survivors`). Una pasada normal guarda en
;; BDD_PIPELINE_SURVIVORS los mutantes que no murieron. Con
;; BDD_PIPELINE_ONLY_SURVIVORS se corren solo los de esa lista y no se escribe
;; nada en el .feature: el resto no se midió, y un manifest los daría por verificados.
(let [lista (System/getenv "BDD_PIPELINE_SURVIVORS")
      identidad (juxt :Path :Original :Mutated)]
  (cond
    (System/getenv "BDD_PIPELINE_ONLY_SURVIVORS")
    (let [vivos (set (map identidad (:survivors (json/parse-string (slurp lista) true))))
          descubrir mutation/discover]
      (alter-var-root #'mutation/discover (fn [_] (fn [feature] (filterv (comp vivos identidad) (descubrir feature)))))
      (alter-var-root #'mutation/write-mutation-metadata! (fn [_] (fn [& _] nil))))

    lista
    (let [escribir mutation/write-mutation-metadata!]
      (alter-var-root
       #'mutation/write-mutation-metadata!
       (fn [_]
         (fn [feature-path feature report & resto]
           (apply escribir feature-path feature report resto)
           (spit lista (json/generate-string
                        {:feature_hash (System/getenv "BDD_PIPELINE_FEATURE_HASH")
                         :survivors (->> (:results report)
                                         (remove #(= "killed" (:Status %)))
                                         (map #(select-keys (:Mutation %) [:Path :Original :Mutated])))}))))))))

;; El informe de texto se perdía cortado al salir con exit 1: se vacía el buffer al escribirlo.
(let [escribir mutation/write-text-report!]
  (alter-var-root #'mutation/write-text-report! (fn [_] (fn [report] (escribir report) (flush)))))

(apply cli/-main *command-line-args*)
