;; Tests de la extensión de mutación de fechas. Corren con `npm test`.
(require '[clojure.test :refer [deftest is run-tests successful?]])
(load-file (str (.getParent (java.io.File. *file*)) "/../clj/date-mutation.clj"))
(require '[date-mutation :as dm])

(deftest fechas-pm-un-dia
  (is (= ["2026-07-14" "2026-07-16"] (dm/date-mutants "2026-07-15"))))

(deftest fecha-hora-segundos-y-dias
  (is (= ["2026-07-15T07:59:59" "2026-07-15T08:00:01" "2026-07-14T08:00:00" "2026-07-16T08:00:00"]
         (dm/date-mutants "2026-07-15T08:00:00"))))

(deftest cruza-fin-de-dia-mes-y-anio
  (is (= ["2026-07-15T23:59:58" "2026-07-16T00:00:00" "2026-07-14T23:59:59" "2026-07-16T23:59:59"] (dm/date-mutants "2026-07-15T23:59:59")))
  (is (= "2026-07-15T23:59:59" (first (dm/date-mutants "2026-07-16T00:00:00"))))
  (is (= ["2026-07-31" "2026-09-01"] [(first (dm/date-mutants "2026-08-01")) (second (dm/date-mutants "2026-08-31"))]))
  (is (= "2027-01-01" (second (dm/date-mutants "2026-12-31"))))
  (is (= "2026-12-31T23:59:59" (first (dm/date-mutants "2027-01-01T00:00:00")))))

(deftest bisiesto
  (is (= ["2028-02-28" "2028-03-01"] [(first (dm/date-mutants "2028-02-29")) (second (dm/date-mutants "2028-02-29"))]))
  (is (= "2028-02-29" (second (dm/date-mutants "2028-02-28"))))
  (is (= "2026-03-01" (second (dm/date-mutants "2026-02-28")))))

(deftest preserva-formato-y-validez
  (doseq [v ["2026-07-15" "2026-01-01" "2028-02-29" "2026-12-31" "0999-12-31"]
          m (dm/date-mutants v)]
    (is (re-matches #"\d{4}-\d{2}-\d{2}" m))
    (is (not= v m))
    (is (= m (str (java.time.LocalDate/parse m)))))
  (doseq [v ["2026-07-15T00:00:00" "2026-12-31T23:59:59" "2028-02-29T12:30:45"]
          m (dm/date-mutants v)]
    (is (re-matches #"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}" m))
    (is (not= v m))))

(deftest no-fechas-quedan-para-el-dither
  (doseq [v ["2026-02-29" "2026-13-01" "2026-00-10" "2026-07-00" "2026-07-15T24:00:00" "2026-07-15T08:00" "hola" "12" "" "2026-7-5"]]
    (is (nil? (dm/date-mutants v)) v)))

(deftest determinista
  (is (= (dm/date-mutants "2026-07-15T08:00:00") (dm/date-mutants "2026-07-15T08:00:00")))
  (let [f (fn [p v] (str v "!"))
        i (fn [_ _ n] (dec n))]
    (is (= (dm/mutants f i "p" "a, 2026-07-15") (dm/mutants f i "p" "a, 2026-07-15")))))

(deftest listas-con-comas
  (let [f (fn [p v] (str v "!"))
        ultimo (fn [_ _ n] (dec n))
        primero (fn [_ _ _] 0)]
    (is (= ["a, 2026-07-14" "a, 2026-07-16"] (dm/mutants f ultimo "p" "a, 2026-07-15")))
    (is (= ["a!, 2026-07-15"] (dm/mutants f primero "p" "a, 2026-07-15")))
    (is (= ["x!"] (dm/mutants f ultimo "p" "x")))))

(let [r (run-tests)] (System/exit (if (successful? r) 0 1)))
