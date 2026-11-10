import pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from wordfreq import top_n, counts

T = "the cat and The dog and the bird. A cat, a Dog!"
assert top_n(T, 2) == [("the", 3), ("a", 2)], top_n(T, 2)
assert top_n(T, 4) == [("the", 3), ("a", 2), ("and", 2), ("cat", 2)], top_n(T, 4)
assert top_n(T, 0) == [] and top_n(T, -3) == []
assert top_n(T, 2, stopwords=["THE", "a"]) == [("and", 2), ("cat", 2)], top_n(T, 2, stopwords=["THE", "a"])
assert top_n(T, 3, ignore_case=False) == [("and", 2), ("cat", 2), ("the", 2)], top_n(T, 3, ignore_case=False)
assert top_n(T, 99)[-1] == ("bird", 1) and len(top_n(T, 99)) == len(counts(T))
with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
    f.write(T)
run = lambda *a: subprocess.run([sys.executable, str(ROOT / "wordfreq.py"), f.name, *a], capture_output=True, text=True)
r = run("--top", "2")
assert r.returncode == 0 and r.stdout == "the\t3\na\t2\n", r.stdout
r = run()
assert r.returncode == 0 and r.stdout.splitlines()[0] == "a\t2" and len(r.stdout.splitlines()) == 6, r.stdout
assert run("--top", "many").returncode == 2
print("OK")
