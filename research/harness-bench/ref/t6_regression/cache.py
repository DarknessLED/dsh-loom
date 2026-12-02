"""Key/value cache whose keys are normalised by core.normalize_key."""

from core import normalize_key


class Cache:
    def __init__(self):
        self._data = {}

    def put(self, key, value):
        self._data[normalize_key(key)] = value

    def get(self, key, default=None):
        return self._data.get(normalize_key(key), default)

    def __len__(self):
        return len(self._data)
